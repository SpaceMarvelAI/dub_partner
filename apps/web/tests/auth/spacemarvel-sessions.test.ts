import {
  applySpaceMarvelLogout,
  isSpaceMarvelSessionActive,
  logoutSpaceMarvelDevice,
  recordSpaceMarvelSession,
  verifySpaceMarvelLogoutToken,
} from "@/lib/auth/spacemarvel-sessions";
import {
  getSpaceMarvelAccessToken,
  revokeAccountTokens,
  revokeTokenPair,
} from "@/lib/auth/spacemarvel-tokens";
import { prisma } from "@/lib/prisma";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../app/api/spacemarvel/logout/route";

const ISSUER = "https://dashboard.test/o";

vi.mock("@/lib/auth/spacemarvel-oidc", () => ({
  spaceMarvelOidcSettings: {
    issuer: "https://dashboard.test/o",
    dashboardBaseUrl: "https://dashboard.test",
  },
}));

vi.mock("@/lib/auth/spacemarvel-tokens", () => ({
  getSpaceMarvelAccessToken: vi.fn(),
  clearDashboardJwtCache: vi.fn(),
  revokeAccountTokens: vi.fn(),
  revokeTokenPair: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    spaceMarvelSession: {
      upsert: vi.fn(),
      findUnique: vi.fn(),
      deleteMany: vi.fn(),
    },
    account: { findFirst: vi.fn() },
  },
}));

const EVENT = { "http://schemas.openid.net/event/backchannel-logout": {} };
let privateKey: CryptoKey;
let jwks: ReturnType<typeof createLocalJWKSet>;
let otherPrivateKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey as CryptoKey;
  const jwk = await exportJWK(pair.publicKey);
  jwk.kid = "k1";
  jwks = createLocalJWKSet({ keys: [jwk] });
  otherPrivateKey = (await generateKeyPair("RS256")).privateKey as CryptoKey;
});

const sign = (claims: Record<string, unknown>, key = privateKey, iss = ISSUER) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(iss)
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(key);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.spaceMarvelSession.deleteMany).mockResolvedValue({ count: 1 } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("verifySpaceMarvelLogoutToken", () => {
  it("accepts a valid logout token with sid", async () => {
    const token = await sign({ sub: "u1", sid: "s1", events: EVENT });
    await expect(verifySpaceMarvelLogoutToken(token, jwks)).resolves.toEqual({ sub: "u1", sid: "s1" });
  });

  it("accepts a legacy token without sid", async () => {
    const token = await sign({ sub: "u1", events: EVENT });
    await expect(verifySpaceMarvelLogoutToken(token, jwks)).resolves.toEqual({ sub: "u1", sid: undefined });
  });

  it("rejects a token signed by another key", async () => {
    const token = await sign({ sub: "u1", events: EVENT }, otherPrivateKey);
    await expect(verifySpaceMarvelLogoutToken(token, jwks)).rejects.toThrow();
  });

  it("rejects a token from another issuer", async () => {
    const token = await sign({ sub: "u1", events: EVENT }, privateKey, "https://evil.test/o");
    await expect(verifySpaceMarvelLogoutToken(token, jwks)).rejects.toThrow();
  });

  it("rejects a token without the back-channel logout event", async () => {
    const token = await sign({ sub: "u1", sid: "s1" });
    await expect(verifySpaceMarvelLogoutToken(token, jwks)).rejects.toThrow(/back-channel/);
  });

  it("rejects a token that carries a nonce", async () => {
    const token = await sign({ sub: "u1", events: EVENT, nonce: "n" });
    await expect(verifySpaceMarvelLogoutToken(token, jwks)).rejects.toThrow(/nonce/);
  });

  it("rejects a token without sub", async () => {
    const token = await sign({ events: EVENT });
    await expect(verifySpaceMarvelLogoutToken(token, jwks)).rejects.toThrow(/sub/);
  });
});

describe("session allowlist", () => {
  it("records and checks a device session", async () => {
    const tokens = { access_token: "a1", refresh_token: "r1", expires_at: 123 };
    await recordSpaceMarvelSession("s1", "user_1", tokens);
    const device = { userId: "user_1", createdAt: expect.any(Date), ...tokens };
    expect(prisma.spaceMarvelSession.upsert).toHaveBeenCalledWith({
      where: { sid: "s1" },
      create: { sid: "s1", ...device },
      update: device,
      select: { sid: true },
    });

    vi.mocked(prisma.spaceMarvelSession.findUnique).mockResolvedValueOnce({ sid: "s1" } as never);
    await expect(isSpaceMarvelSessionActive("s1")).resolves.toBe(true);
    vi.mocked(prisma.spaceMarvelSession.findUnique).mockResolvedValueOnce(null as never);
    await expect(isSpaceMarvelSessionActive("s1")).resolves.toBe(false);
  });

  it("ends only the device for a sid logout", async () => {
    await applySpaceMarvelLogout({ sub: "u1", sid: "s1" });
    expect(prisma.spaceMarvelSession.deleteMany).toHaveBeenCalledWith({ where: { sid: "s1" } });
    expect(prisma.account.findFirst).not.toHaveBeenCalled();
  });

  it("ends every device of the user for a legacy logout", async () => {
    vi.mocked(prisma.account.findFirst).mockResolvedValue({ userId: "user_1" } as never);
    await applySpaceMarvelLogout({ sub: "u1" });
    expect(prisma.account.findFirst).toHaveBeenCalledWith({
      where: { provider: "spacemarvel", providerAccountId: "u1" },
      select: { userId: true },
    });
    expect(prisma.spaceMarvelSession.deleteMany).toHaveBeenCalledWith({ where: { userId: "user_1" } });
  });

  it("is a no-op for an unknown user on a legacy logout", async () => {
    vi.mocked(prisma.account.findFirst).mockResolvedValue(null as never);
    await expect(applySpaceMarvelLogout({ sub: "nobody" })).resolves.toBe(0);
    expect(prisma.spaceMarvelSession.deleteMany).not.toHaveBeenCalled();
  });
});

describe("logoutSpaceMarvelDevice", () => {
  it("deletes the device and asks the dashboard to log it out everywhere", async () => {
    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue("dot-token");
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);

    await logoutSpaceMarvelDevice({ userId: "user_1", sid: "s1" });

    expect(prisma.spaceMarvelSession.deleteMany).toHaveBeenCalledWith({ where: { sid: "s1" } });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://dashboard.test/api/rbac/auth/workos/logout/",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer dot-token" }),
        body: JSON.stringify({ sid: "s1" }),
      }),
    );
  });

  it("skips the dashboard call without a stored token and never throws", async () => {
    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue(null);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(logoutSpaceMarvelDevice({ userId: "user_1", sid: "s1" })).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();

    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue("dot-token");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(logoutSpaceMarvelDevice({ userId: "user_1", sid: "s1" })).resolves.toBeUndefined();
  });
});

describe("logoutSpaceMarvelDevice tokens", () => {
  const pair = { access_token: "a1", refresh_token: "r1" };

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getSpaceMarvelAccessToken).mockReset();
    vi.mocked(prisma.spaceMarvelSession.findUnique).mockResolvedValue(pair as never);
  });

  it("refreshes once when the dashboard refuses the token", async () => {
    vi.mocked(getSpaceMarvelAccessToken)
      .mockResolvedValueOnce("refused")
      .mockResolvedValueOnce("fresh");
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("{}", { status: 401 }))
      .mockResolvedValueOnce(new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);

    await logoutSpaceMarvelDevice({ userId: "user_1", sid: "s1" });

    expect(fetchMock.mock.calls.map(([, init]) => init.headers.Authorization)).toEqual([
      "Bearer refused",
      "Bearer fresh",
    ]);
    expect(getSpaceMarvelAccessToken).toHaveBeenLastCalledWith("user_1", {
      sid: "s1",
      forceRefresh: true,
    });
  });

  it.each([
    ["is down", () => Promise.reject(new Error("down"))],
    ["answers an error", () => Promise.resolve(new Response("", { status: 500 }))],
  ])("still ends the device here when the dashboard %s", async (_name, answer) => {
    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue("a1");
    vi.stubGlobal("fetch", vi.fn(answer));

    await logoutSpaceMarvelDevice({ userId: "user_1", sid: "s1" });

    expect(prisma.spaceMarvelSession.deleteMany).toHaveBeenCalledWith({ where: { sid: "s1" } });
    expect(revokeTokenPair).toHaveBeenCalledWith(pair);
    expect(console.error).toHaveBeenCalled();
  });

  it("revokes the Account tokens for a login without a sid", async () => {
    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue("a1");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}")));

    await logoutSpaceMarvelDevice({ userId: "user_1" });

    expect(revokeAccountTokens).toHaveBeenCalledWith("user_1");
    expect(prisma.spaceMarvelSession.deleteMany).not.toHaveBeenCalled();
  });
});

describe("POST /api/spacemarvel/logout", () => {
  const post = (body: unknown) =>
    POST(
      new NextRequest("http://localhost:8888/api/spacemarvel/logout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  it("requires a logout_token", async () => {
    expect((await post({})).status).toBe(400);
  });

  it("rejects an unverifiable token", async () => {
    expect((await post({ logout_token: "not-a-jwt" })).status).toBe(401);
  });
});
