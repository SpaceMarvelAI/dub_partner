import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    account: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    // No devices: these tests cover the Account fallback. Devices: spacemarvel-two-devices.test.ts.
    spaceMarvelSession: { findMany: vi.fn(async () => []) },
  },
}));

const TOKEN_URL = "https://dashboard.example/o/token/";
const REVOKE_URL = "https://dashboard.example/o/revoke_token/";
const DASHBOARD_TOKEN_URL =
  "https://dashboard.example/api/rbac/auth/dashboard-token/";

const now = () => Math.floor(Date.now() / 1000);

const fakeRedisStore = new Map<string, unknown>();
const fakeRedisSets = new Map<string, Set<string>>();
vi.mock("@/lib/upstash/redis", () => ({
  redis: {
    get: vi.fn(async (k: string) => fakeRedisStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: unknown) => {
      fakeRedisStore.set(k, v);
      return "OK";
    }),
    sadd: vi.fn(async (k: string, m: string) => {
      const set = fakeRedisSets.get(k) ?? new Set<string>();
      set.add(m);
      fakeRedisSets.set(k, set);
      return 1;
    }),
    expire: vi.fn(async () => 1),
    smembers: vi.fn(async (k: string) => [...(fakeRedisSets.get(k) ?? [])]),
    del: vi.fn(async (...keys: string[]) => {
      keys.forEach((k) => {
        fakeRedisStore.delete(k);
        fakeRedisSets.delete(k);
      });
      return keys.length;
    }),
  },
}));

async function load() {
  vi.resetModules();

  // Import prisma FIRST so the mocked instance exists before the tokens
  // module (which imports it) is evaluated.
  const { prisma } = await import("@/lib/prisma");
  const tokens = await import("@/lib/auth/spacemarvel-tokens");

  const account = prisma.account as unknown as {
    findFirst: Mock;
    updateMany: Mock;
    findUnique: Mock;
    update: Mock;
  };

  return { account, tokens };
}

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  const calls: { url: string; init?: RequestInit }[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      return handler(url, init);
    }),
  );

  return calls;
}

beforeEach(() => {
  fakeRedisStore.clear();
  fakeRedisSets.clear();
  vi.stubEnv("SPACEMARVEL_OIDC_ISSUER", "https://dashboard.example/o");
  vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_ID", "client-id");
  vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_SECRET", "client-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("updateSpaceMarvelAccountTokens", () => {
  it("updates the account by provider + providerAccountId", async () => {
    const { account, tokens } = await load();
    account.updateMany.mockResolvedValue({ count: 1 });

    await tokens.updateSpaceMarvelAccountTokens({
      providerAccountId: "sub-1",
      access_token: "access-1",
      refresh_token: "refresh-1",
      expires_at: 123,
      id_token: "id-1",
      scope: "openid profile email offline_access",
      token_type: "Bearer",
    });

    expect(account.updateMany).toHaveBeenCalledWith({
      where: { provider: "spacemarvel", providerAccountId: "sub-1" },
      data: {
        access_token: "access-1",
        refresh_token: "refresh-1",
        expires_at: 123,
        id_token: "id-1",
        scope: "openid profile email offline_access",
        token_type: "Bearer",
      },
    });
  });

  it("never throws when the database update fails", async () => {
    const { account, tokens } = await load();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    account.updateMany.mockRejectedValue(new Error("db down"));

    await expect(
      tokens.updateSpaceMarvelAccountTokens({
        providerAccountId: "sub-1",
        access_token: "access-1",
      }),
    ).resolves.toBeUndefined();

    consoleError.mockRestore();
  });
});

describe("getSpaceMarvelAccessToken", () => {
  it("returns null when the user has no SpaceMarvel account", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue(null);

    expect(await tokens.getSpaceMarvelAccessToken("user-1")).toBeNull();
  });

  it("returns the cached token when it is not close to expiry", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "cached",
      refresh_token: "refresh-1",
      expires_at: now() + 3600,
    });
    const calls = mockFetch(() => {
      throw new Error("should not fetch");
    });

    expect(await tokens.getSpaceMarvelAccessToken("user-1")).toBe("cached");
    expect(calls).toHaveLength(0);
  });

  it("refreshes within 5 minutes of expiry and stores the rotated pair", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "old",
      refresh_token: "refresh-1",
      expires_at: now() + 60,
    });
    const calls = mockFetch(
      () =>
        new Response(
          JSON.stringify({
            access_token: "new",
            refresh_token: "refresh-2",
            expires_in: 3600,
            token_type: "Bearer",
            scope: "openid",
          }),
          { status: 200 },
        ),
    );

    expect(await tokens.getSpaceMarvelAccessToken("user-1")).toBe("new");

    expect(calls[0].url).toBe(TOKEN_URL);
    const body = calls[0].init?.body as URLSearchParams;
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-1");
    expect(body.get("client_id")).toBe("client-id");
    expect(body.get("client_secret")).toBe("client-secret");

    expect(account.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "acct" },
        data: expect.objectContaining({
          access_token: "new",
          refresh_token: "refresh-2",
          expires_at: expect.any(Number),
        }),
      }),
    );
  });

  it("keeps the old refresh token when the dashboard does not rotate it", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "old",
      refresh_token: "refresh-1",
      expires_at: now() - 10,
    });
    mockFetch(
      () =>
        new Response(JSON.stringify({ access_token: "new", expires_in: 60 }), {
          status: 200,
        }),
    );

    expect(await tokens.getSpaceMarvelAccessToken("user-1")).toBe("new");
    expect(account.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ refresh_token: "refresh-1" }),
      }),
    );
  });

  it("clears the stored pair on invalid_grant", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "old",
      refresh_token: "dead",
      expires_at: now() - 10,
    });
    mockFetch(
      () =>
        new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
        }),
    );

    account.findUnique.mockResolvedValue({
      access_token: "old",
      refresh_token: "dead",
    });
    expect(await tokens.getSpaceMarvelAccessToken("user-1")).toBeNull();
    expect(account.updateMany).toHaveBeenCalledWith({
      where: { id: "acct", refresh_token: "dead" },
      data: {
        access_token: null,
        refresh_token: null,
        expires_at: null,
        id_token: null,
      },
    });
  });
});

describe("concurrent refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("uses the winner's tokens instead of clearing on invalid_grant", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "old",
      refresh_token: "spent",
      expires_at: now() - 10,
    });
    account.findUnique.mockResolvedValue({
      access_token: "fresh-access",
      refresh_token: "rotated",
    });
    mockFetch(
      () =>
        new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
        }),
    );

    expect(await tokens.getSpaceMarvelAccessToken("user-1")).toBe(
      "fresh-access",
    );
    expect(account.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ refresh_token: null }),
      }),
    );
  });

  it("runs one refresh for parallel callers", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "old",
      refresh_token: "r1",
      expires_at: now() - 10,
    });
    const calls = mockFetch(
      () =>
        new Response(
          JSON.stringify({
            access_token: "a2",
            refresh_token: "r2",
            expires_in: 3600,
          }),
        ),
    );
    const [a, b] = await Promise.all([
      tokens.getSpaceMarvelAccessToken("user-1"),
      tokens.getSpaceMarvelAccessToken("user-1"),
    ]);
    expect([a, b]).toEqual(["a2", "a2"]);
    expect(calls).toHaveLength(1);
  });
});

describe("dashboard JWT cache", () => {
  const jwtWithExp = (exp: number) =>
    `h.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.s`;

  it("reuses a cached JWT instead of exchanging again", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "dot",
      refresh_token: "r",
      expires_at: now() + 3600,
    });
    const jwt = jwtWithExp(now() + 3600);
    const calls = mockFetch(
      () => new Response(JSON.stringify({ access_token: jwt })),
    );

    expect(await tokens.getDashboardJwt("user-1")).toBe(jwt);
    expect(await tokens.getDashboardJwt("user-1")).toBe(jwt);
    expect(calls).toHaveLength(1);
  });

  it("does not cache a JWT that is about to expire", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "dot",
      refresh_token: "r",
      expires_at: now() + 3600,
    });
    const calls = mockFetch(
      () =>
        new Response(JSON.stringify({ access_token: jwtWithExp(now() + 30) })),
    );

    await tokens.getDashboardJwt("user-1");
    await tokens.getDashboardJwt("user-1");
    expect(calls).toHaveLength(2);
  });

  it("clears a user's cached JWTs", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "dot",
      refresh_token: "r",
      expires_at: now() + 3600,
    });
    const calls = mockFetch(
      () =>
        new Response(
          JSON.stringify({ access_token: jwtWithExp(now() + 3600) }),
        ),
    );

    await tokens.getDashboardJwt("user-1");
    await tokens.clearDashboardJwtCache("user-1");
    await tokens.getDashboardJwt("user-1");
    expect(calls).toHaveLength(2);
  });
});

describe("getDashboardJwt", () => {
  it("exchanges the DOT token for a dashboard JWT", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "dot-token",
      refresh_token: "refresh-1",
      expires_at: now() + 3600,
    });
    const calls = mockFetch(
      () =>
        new Response(JSON.stringify({ access_token: "dashboard-jwt" }), {
          status: 200,
        }),
    );

    expect(await tokens.getDashboardJwt("user-1", "ws-1")).toBe(
      "dashboard-jwt",
    );

    expect(calls[0].url).toBe(DASHBOARD_TOKEN_URL);
    expect(new Headers(calls[0].init?.headers).get("authorization")).toBe(
      "Bearer dot-token",
    );
    expect(calls[0].init?.body).toBe(
      JSON.stringify({ subscription_workspace_id: "ws-1" }),
    );
  });

  it("falls back to the DOT token when the exchange fails", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "dot-token",
      refresh_token: "refresh-1",
      expires_at: now() + 3600,
    });
    mockFetch(() => new Response("boom", { status: 500 }));

    expect(await tokens.getDashboardJwt("user-1")).toBe("dot-token");
  });
});

describe("dashboardFetch", () => {
  it("retries once with a refreshed token after a 401", async () => {
    const { account, tokens } = await load();
    const state = {
      id: "acct",
      access_token: "dot-1",
      refresh_token: "refresh-1",
      expires_at: now() + 3600,
    };
    account.findFirst.mockImplementation(async () => ({ ...state }));
    account.update.mockImplementation(async ({ data }: { data: object }) => {
      Object.assign(state, data);
      return state;
    });

    let exchange = 0;
    let targetCalls = 0;
    const calls = mockFetch((url) => {
      if (url === DASHBOARD_TOKEN_URL) {
        exchange += 1;
        return new Response(
          JSON.stringify({ access_token: `jwt-${exchange}` }),
          { status: 200 },
        );
      }
      if (url === TOKEN_URL) {
        return new Response(
          JSON.stringify({
            access_token: "dot-2",
            refresh_token: "refresh-2",
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }
      if (url === "https://dashboard.example/api/v1/thing") {
        targetCalls += 1;
        return new Response("ok", { status: targetCalls === 1 ? 401 : 200 });
      }
      throw new Error(`unexpected fetch: ${url}`);
    });

    const response = await tokens.dashboardFetch("user-1", "/api/v1/thing");

    expect(response.status).toBe(200);
    expect(targetCalls).toBe(2);

    const targetRequests = calls.filter((call) =>
      call.url.endsWith("/api/v1/thing"),
    );
    expect(
      new Headers(targetRequests[1].init?.headers).get("authorization"),
    ).toBe("Bearer jwt-2");
  });
});

describe("revokeAccountTokens", () => {
  it("revokes the access and refresh tokens", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "access-1",
      refresh_token: "refresh-1",
    });
    const calls = mockFetch(() => new Response(null, { status: 200 }));

    await tokens.revokeAccountTokens("user-1");

    expect(calls.map((call) => call.url)).toEqual([REVOKE_URL, REVOKE_URL]);
    expect(
      calls.map((call) =>
        (call.init?.body as URLSearchParams).get("token_type_hint"),
      ),
    ).toEqual(["access_token", "refresh_token"]);
    expect(account.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "acct" } }),
    );
  });

  it("never throws when the dashboard or database is unavailable", async () => {
    const { account, tokens } = await load();
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "access-1",
      refresh_token: "refresh-1",
    });
    account.update.mockRejectedValue(new Error("db down"));
    mockFetch(() => {
      throw new Error("network down");
    });

    await expect(
      tokens.revokeAccountTokens("user-1"),
    ).resolves.toBeUndefined();
  });
});

describe("dashboardFetch requireJwt", () => {
  const accountWithValidToken = (account: { findFirst: Mock }) =>
    account.findFirst.mockResolvedValue({
      id: "acct",
      access_token: "dot-token",
      refresh_token: "refresh-1",
      expires_at: now() + 3600,
    });

  it("throws SpaceMarvelReconnectError when the JWT exchange fails", async () => {
    const { account, tokens } = await load();
    accountWithValidToken(account);
    mockFetch((url) =>
      url === DASHBOARD_TOKEN_URL
        ? new Response("nope", { status: 500 })
        : new Response("ok"),
    );

    await expect(
      tokens.dashboardFetch("user-1", "/api/v1/thing", undefined, {
        requireJwt: true,
      }),
    ).rejects.toMatchObject({ name: "SpaceMarvelReconnectError" });
  });

  it("falls back to the DOT token without requireJwt", async () => {
    const { account, tokens } = await load();
    accountWithValidToken(account);
    const calls = mockFetch((url) =>
      url === DASHBOARD_TOKEN_URL
        ? new Response("nope", { status: 500 })
        : new Response("ok"),
    );

    await tokens.dashboardFetch("user-1", "/api/v1/thing");

    const target = calls.find((call) => call.url.endsWith("/api/v1/thing"));
    expect(new Headers(target?.init?.headers).get("authorization")).toBe(
      "Bearer dot-token",
    );
  });
});
