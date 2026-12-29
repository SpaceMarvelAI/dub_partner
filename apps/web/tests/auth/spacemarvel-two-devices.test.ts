import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Two devices of one user against a small in-memory database and dashboard.

type Row = Record<string, any>;
const db = vi.hoisted(() => ({ devices: [] as Row[], accounts: [] as Row[] }));

vi.mock("@/lib/prisma", () => {
  const matches = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, want]) => {
      if (key === "OR") return want.some((w: Row) => matches(row, w));
      if (want && typeof want === "object" && "not" in want) {
        return row[key] !== want.not;
      }
      return row[key] === want;
    });
  const model = (rows: () => Row[]) => {
    const find = async ({ where }: Row) => {
      const row = rows().find((r) => matches(r, where));
      return row ? { ...row } : null;
    };
    const updateMany = async ({ where, data }: Row) => {
      const hit = rows().filter((r) => matches(r, where));
      hit.forEach((r) => Object.assign(r, data));
      return { count: hit.length };
    };
    return {
      findFirst: find,
      findUnique: find,
      findMany: async ({ where, take }: Row) =>
        rows()
          .filter((r) => matches(r, where))
          .sort((a, b) => b.createdAt - a.createdAt)
          .slice(0, take)
          .map((r) => ({ ...r })),
      updateMany,
      update: updateMany,
      upsert: async ({ where, create, update }: Row) => {
        const row = rows().find((r) => matches(r, where));
        row ? Object.assign(row, update) : rows().push({ ...create });
      },
      deleteMany: async ({ where }: Row) => {
        const gone = rows().filter((r) => matches(r, where));
        gone.forEach((r) => rows().splice(rows().indexOf(r), 1));
        return { count: gone.length };
      },
    };
  };
  return {
    prisma: {
      spaceMarvelSession: model(() => db.devices),
      account: model(() => db.accounts),
    },
  };
});

vi.mock("@/lib/upstash/redis", () => ({
  redis: { smembers: async () => [], del: async () => 0 },
}));

vi.mock("@/lib/auth/spacemarvel-oidc", () => ({
  SPACEMARVEL_OIDC_PROVIDER_ID: "spacemarvel",
  spaceMarvelOidcSettings: {
    issuer: "https://dashboard.test/o",
    dashboardBaseUrl: "https://dashboard.test",
    tokenEndpoint: "https://dashboard.test/o/token/",
    revokeEndpoint: "https://dashboard.test/o/revoke_token/",
    clientId: "client-id",
    clientSecret: "client-secret",
  },
}));

import {
  logoutSpaceMarvelDevice,
  recordSpaceMarvelSession,
} from "@/lib/auth/spacemarvel-sessions";
import {
  dropAccountTokenCopy,
  getSpaceMarvelAccessToken,
} from "@/lib/auth/spacemarvel-tokens";

const now = () => Math.floor(Date.now() / 1000);
let access: Set<string>;
let refresh: Set<string>;
let loggedOut: string[];
let tokenEndpointDown: boolean;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => {});
  db.devices.length = 0;
  db.accounts.length = 0;
  access = new Set();
  refresh = new Set();
  loggedOut = [];
  tokenEndpointDown = false;

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/workos/logout/")) {
        const bearer = new Headers(init.headers).get("authorization")!.slice(7);
        if (!access.has(bearer)) return new Response("{}", { status: 401 });
        loggedOut.push(JSON.parse(init.body as string).sid);
        return new Response("{}");
      }
      const body = init.body as URLSearchParams;
      if (url.endsWith("/revoke_token/")) {
        access.delete(body.get("token")!);
        refresh.delete(body.get("token")!);
        return new Response("{}");
      }
      if (tokenEndpointDown) return new Response("", { status: 503 });
      const spent = body.get("refresh_token")!;
      if (!refresh.delete(spent)) {
        return new Response('{"error":"invalid_grant"}', { status: 400 });
      }
      access.add(`${spent}-access`);
      refresh.add(`${spent}-next`);
      return Response.json({
        access_token: `${spent}-access`,
        refresh_token: `${spent}-next`,
        expires_in: 86400,
      });
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function signIn(sid: string) {
  vi.advanceTimersByTime(1000);
  access.add(`${sid}-a`);
  refresh.add(`${sid}-r`);
  await recordSpaceMarvelSession(sid, "user_1", {
    access_token: `${sid}-a`,
    refresh_token: `${sid}-r`,
    expires_at: now() + 86400,
  });
}

const logout = (sid: string) =>
  logoutSpaceMarvelDevice({ userId: "user_1", sid });

/** A day later: every access token has expired. */
function expireAccessTokens() {
  access.clear();
  vi.advanceTimersByTime(86400 * 1000);
}

describe("two devices of one user", () => {
  it("logs each device out at the dashboard and leaves the other's tokens alone", async () => {
    await signIn("laptop");
    await signIn("phone");

    await logout("laptop");
    expect(loggedOut).toEqual(["laptop"]);
    expect([...access]).toEqual(["phone-a"]);
    expect([...refresh]).toEqual(["phone-r"]);
    await expect(getSpaceMarvelAccessToken("user_1")).resolves.toBe("phone-a");

    await logout("phone");
    expect(loggedOut).toEqual(["laptop", "phone"]);
    expect(access.size + refresh.size + db.devices.length).toBe(0);
  });

  it("still works a day later, when the access tokens have expired", async () => {
    await signIn("laptop");
    await signIn("phone");
    expireAccessTokens();

    await logout("laptop");
    await logout("phone");

    expect(loggedOut).toEqual(["laptop", "phone"]);
    expect(access.size + refresh.size).toBe(0);
  });

  it("uses another device's token when this device's own is dead, without revoking it", async () => {
    await signIn("laptop");
    await signIn("phone");
    access.delete("laptop-a");
    refresh.delete("laptop-r");

    await logout("laptop");

    expect(loggedOut).toEqual(["laptop"]);
    expect(db.devices.map((d) => d.sid)).toEqual(["phone"]);
    expect(refresh.size).toBe(1);
  });

  it("uses the newest device's token when no device is named", async () => {
    await signIn("laptop");
    await signIn("phone");
    await expect(getSpaceMarvelAccessToken("user_1")).resolves.toBe("phone-a");

    await signIn("laptop");
    await expect(getSpaceMarvelAccessToken("user_1")).resolves.toBe("laptop-a");
  });

  it("asks an unreachable dashboard once, not once per device", async () => {
    await signIn("laptop");
    await signIn("phone");
    expireAccessTokens();
    tokenEndpointDown = true;

    await expect(getSpaceMarvelAccessToken("user_1")).resolves.toBeNull();

    expect(fetch).toHaveBeenCalledTimes(1);
    expect([...refresh]).toEqual(["laptop-r", "phone-r"]);
  });
});

describe("tokens on the Account row", () => {
  const account = (token: string) => {
    access.add(`${token}-a`);
    refresh.add(`${token}-r`);
    db.accounts.push({
      id: "acct",
      userId: "user_1",
      provider: "spacemarvel",
      providerAccountId: "sub-1",
      access_token: `${token}-a`,
      refresh_token: `${token}-r`,
      expires_at: now() + 86400,
    });
  };

  it("still logs out a device that signed in before tokens were stored per device", async () => {
    account("old");
    db.devices.push({ sid: "laptop", userId: "user_1", createdAt: new Date() });

    await logout("laptop");

    expect(loggedOut).toEqual(["laptop"]);
    expect(db.devices).toHaveLength(0);
  });

  it("drops the copy of a new login's tokens but keeps an older login's", async () => {
    account("laptop");
    await dropAccountTokenCopy("sub-1", "phone-a");
    expect(db.accounts[0].refresh_token).toBe("laptop-r");

    await dropAccountTokenCopy("sub-1", "laptop-a");
    expect(db.accounts[0]).toMatchObject({ access_token: null, refresh_token: null });
  });
});
