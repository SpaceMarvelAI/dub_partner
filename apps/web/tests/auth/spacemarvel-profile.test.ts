import { Prisma } from "@prisma/client";
import {
  SignJWT,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
} from "jose";
import { createHash } from "node:crypto";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    projectUsers: {
      findMany: vi.fn(),
    },
    project: {
      updateMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/storage", () => ({
  storage: { upload: vi.fn() },
  isStored: (url: string) => url.startsWith("https://r2.example/"),
}));

const ISSUER = "https://dashboard.example/o";
const KID = "test-kid";

let keys: { publicKey: CryptoKey; privateKey: CryptoKey };
let otherKeys: { publicKey: CryptoKey; privateKey: CryptoKey };
let jwks: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  keys = await generateKeyPair("RS256");
  otherKeys = await generateKeyPair("RS256");

  const publicJwk: JWK = await exportJWK(keys.publicKey);
  jwks = createLocalJWKSet({
    keys: [{ ...publicJwk, kid: KID, alg: "RS256", use: "sig" }],
  });
});

async function load() {
  vi.resetModules();

  const { prisma } = await import("@/lib/prisma");
  const { storage } = await import("@/lib/storage");
  const profile = await import("@/lib/auth/spacemarvel-profile");

  return {
    prisma: prisma as any,
    storage: storage as any,
    profile,
  };
}

async function sign({
  claims = {},
  issuer = ISSUER,
  sub = "user-sub",
  exp = "2m",
  privateKey = keys.privateKey,
  kid = KID,
}: {
  claims?: Record<string, unknown>;
  issuer?: string;
  sub?: string;
  exp?: string | number;
  privateKey?: CryptoKey;
  kid?: string;
} = {}) {
  return new SignJWT({ kind: "profile", ...claims })
    .setProtectedHeader({ alg: "RS256", kid })
    .setIssuer(issuer)
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(exp)
    .sign(privateKey);
}

function mockFetch(handler: () => Response) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return handler();
    }),
  );
  return calls;
}

beforeEach(() => {
  vi.stubEnv("SPACEMARVEL_OIDC_ISSUER", ISSUER);
  vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_ID", "client-id");
  vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_SECRET", "client-secret");
  vi.clearAllMocks();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("verifySpaceMarvelSyncToken", () => {
  it("accepts a valid RS256 sync token", async () => {
    const { profile } = await load();
    const token = await sign({ claims: { kind: "profile" } });

    await expect(
      profile.verifySpaceMarvelSyncToken(token, jwks),
    ).resolves.toMatchObject({ sub: "user-sub", kind: "profile" });
  });

  it("rejects an expired token", async () => {
    const { profile } = await load();
    const token = await sign({
      exp: Math.floor(Date.now() / 1000) - 10,
    });

    await expect(
      profile.verifySpaceMarvelSyncToken(token, jwks),
    ).rejects.toThrow();
  });

  it("rejects a token signed by another key", async () => {
    const { profile } = await load();
    const token = await sign({ privateKey: otherKeys.privateKey });

    await expect(
      profile.verifySpaceMarvelSyncToken(token, jwks),
    ).rejects.toThrow();
  });

  it("rejects a token from another issuer", async () => {
    const { profile } = await load();
    const token = await sign({ issuer: "https://evil.example/o" });

    await expect(
      profile.verifySpaceMarvelSyncToken(token, jwks),
    ).rejects.toThrow();
  });

  it("rejects an unknown kind", async () => {
    const { profile } = await load();
    const token = await sign({ claims: { kind: "not-a-kind" } });

    await expect(
      profile.verifySpaceMarvelSyncToken(token, jwks),
    ).rejects.toThrow(/kind/);
  });
});

describe("fetchSpaceMarvelUserinfo", () => {
  it("calls the dashboard userinfo endpoint with the bearer token", async () => {
    const { profile } = await load();
    const calls = mockFetch(
      () =>
        new Response(JSON.stringify({ full_name: "Person" }), { status: 200 }),
    );

    await expect(profile.fetchSpaceMarvelUserinfo("dot")).resolves.toEqual({
      full_name: "Person",
    });

    expect(calls[0].url).toBe(`${ISSUER}/userinfo/`);
    expect(new Headers(calls[0].init?.headers).get("authorization")).toBe(
      "Bearer dot",
    );
  });

  it("returns null when the dashboard rejects the token", async () => {
    const { profile } = await load();
    mockFetch(() => new Response("nope", { status: 401 }));

    await expect(profile.fetchSpaceMarvelUserinfo("dot")).resolves.toBeNull();
  });
});

describe("syncSpaceMarvelUserProfile", () => {
  it("updates name and copies the avatar into our storage", async () => {
    const { prisma, storage, profile } = await load();
    prisma.user.findUnique.mockResolvedValue({ name: "Old", image: null });
    prisma.user.update.mockResolvedValue({});
    storage.upload.mockResolvedValue({
      url: "https://r2.example/avatars/u1/abc",
    });

    await expect(
      profile.syncSpaceMarvelUserProfile("u1", {
        full_name: "New Name",
        picture: "https://bucket.s3.amazonaws.com/a.png?X-Amz-Signature=1",
      }),
    ).resolves.toEqual({
      name: "New Name",
      image: "https://r2.example/avatars/u1/abc",
    });

    expect(storage.upload).toHaveBeenCalledWith(
      expect.objectContaining({
        key: expect.stringMatching(/^avatars\/u1\//),
        body: "https://bucket.s3.amazonaws.com/a.png?X-Amz-Signature=1",
      }),
    );
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { name: "New Name", image: "https://r2.example/avatars/u1/abc" },
    });
  });

  it("does nothing when the profile has not changed", async () => {
    const { prisma, profile } = await load();
    prisma.user.findUnique.mockResolvedValue({
      name: "Same",
      image: "https://r2.example/avatars/u1/abc",
    });

    await expect(
      profile.syncSpaceMarvelUserProfile("u1", { full_name: "Same" }),
    ).resolves.toEqual({});
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("skips re-copying the same avatar source", async () => {
    const { prisma, storage, profile } = await load();
    const picture = "https://bucket.s3.amazonaws.com/a.png?X-Amz-Signature=2";
    const tag = createHash("sha1")
      .update(profile.avatarSource(picture)!)
      .digest("hex")
      .slice(0, 16);
    prisma.user.findUnique.mockResolvedValue({
      name: "Same",
      image: `https://r2.example/avatars/u1/${tag}`,
    });

    await profile.syncSpaceMarvelUserProfile("u1", { picture });

    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("returns {} for a user that does not exist", async () => {
    const { prisma, profile } = await load();
    prisma.user.findUnique.mockResolvedValue(null);

    await expect(
      profile.syncSpaceMarvelUserProfile("missing", { full_name: "X" }),
    ).resolves.toEqual({});
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("still updates the name when the avatar copy fails", async () => {
    const { prisma, storage, profile } = await load();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    prisma.user.findUnique.mockResolvedValue({ name: "Old", image: null });
    prisma.user.update.mockResolvedValue({});
    storage.upload.mockRejectedValue(new Error("storage down"));

    await expect(
      profile.syncSpaceMarvelUserProfile("u1", {
        full_name: "New",
        picture: "https://bucket.s3.amazonaws.com/a.png",
      }),
    ).resolves.toEqual({ name: "New" });

    consoleError.mockRestore();
  });

  it("applies every dashboard profile claim", async () => {
    const { prisma, storage, profile } = await load();
    prisma.user.findUnique.mockResolvedValue({
      name: "Old",
      image: null,
      phone: null,
      address: null,
      bio: null,
      employer: null,
      profileSlug: null,
      githubTopLanguages: null,
      githubCompany: null,
      githubLocation: null,
      theme: null,
    });
    prisma.user.update.mockResolvedValue({});
    storage.upload.mockResolvedValue({
      url: "https://r2.example/avatars/u1/tag",
    });

    const result = await profile.syncSpaceMarvelUserProfile("u1", {
      full_name: "New Name",
      picture: "https://bucket.s3.amazonaws.com/a.png",
      phone: "+91 98765 43210",
      address: "Street, city",
      bio: "A short bio",
      employer: "SpaceMarvel",
      profile_slug: "new-name-123",
      github_top_languages: ["TypeScript", "Python"],
      github_company: "SpaceMarvel",
      github_location: "Kolkata",
      theme: "dark",
    });

    expect(result).toMatchObject({
      name: "New Name",
      phone: "+91 98765 43210",
      address: "Street, city",
      bio: "A short bio",
      employer: "SpaceMarvel",
      profileSlug: "new-name-123",
      githubTopLanguages: ["TypeScript", "Python"],
      githubCompany: "SpaceMarvel",
      githubLocation: "Kolkata",
      theme: "dark",
    });
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          phone: "+91 98765 43210",
          profileSlug: "new-name-123",
        }),
      }),
    );
  });

  it("clears picture and github languages on an explicit null", async () => {
    const { prisma, profile } = await load();
    prisma.user.findUnique.mockResolvedValue({
      name: "Same",
      image: "https://old.example/avatar.png",
      phone: "123",
      githubTopLanguages: ["TypeScript"],
    });
    prisma.user.update.mockResolvedValue({});

    await profile.syncSpaceMarvelUserProfile("u1", {
      picture: null,
      github_top_languages: null,
      // ChatPlatform's rule: a null string claim means "not provided", not
      // "clear", so phone is left alone.
      phone: null,
    });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: { image: null, githubTopLanguages: Prisma.DbNull },
    });
  });

  it("keeps fields when their claim is missing", async () => {
    const { prisma, profile } = await load();
    prisma.user.findUnique.mockResolvedValue({
      name: "Same",
      image: "https://old.example/avatar.png",
      phone: "123",
      bio: "Kept",
    });

    await expect(profile.syncSpaceMarvelUserProfile("u1", {})).resolves.toEqual(
      {},
    );
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("ignores an email-shaped full_name", async () => {
    const { prisma, profile } = await load();
    prisma.user.findUnique.mockResolvedValue({ name: "Keep", image: null });

    await expect(
      profile.syncSpaceMarvelUserProfile("u1", {
        full_name: "someone@example.com",
      }),
    ).resolves.toEqual({});
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("ignores a malformed profile slug", async () => {
    const { prisma, profile } = await load();
    prisma.user.findUnique.mockResolvedValue({
      name: "Same",
      image: null,
      profileSlug: null,
    });

    await expect(
      profile.syncSpaceMarvelUserProfile("u1", {
        profile_slug: "Not A Slug!",
      }),
    ).resolves.toEqual({});
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
});

describe("syncSpaceMarvelPlanClaims", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stores the plan claims on the user", async () => {
    const { prisma, profile } = await load();
    prisma.user.update.mockResolvedValue({});

    await profile.syncSpaceMarvelPlanClaims("u1", {
      plan: "business",
      plan_type: "business",
      subscription_workspace_plan: "business",
      user_plan: "pro",
      business_plan_lapsed: true,
      subscription_workspace_id: "ws-1",
    });

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "u1" },
      data: expect.objectContaining({
        spacemarvelPlan: "business",
        spacemarvelPlanType: "business",
        spacemarvelSubscriptionWorkspacePlan: "business",
        spacemarvelUserPlan: "pro",
        spacemarvelPlanLapsed: true,
        spacemarvelSubscriptionWorkspaceId: "ws-1",
        spacemarvelPlanSyncedAt: expect.any(Date),
      }),
    });
    expect(prisma.project.updateMany).not.toHaveBeenCalled();
  });

  it("never clears fields absent from a partial response", async () => {
    const { prisma, profile } = await load();
    prisma.user.update.mockResolvedValue({});

    await profile.syncSpaceMarvelPlanClaims("u1", { plan: "pro" });

    const data = prisma.user.update.mock.calls[0][0].data;
    expect(data).toMatchObject({ spacemarvelPlan: "pro" });
    expect(data).not.toHaveProperty("spacemarvelSubscriptionWorkspacePlan");
    expect(data).not.toHaveProperty("spacemarvelPlanLapsed");
  });

  const OWNED_FILTER = {
    userId: "u1",
    role: "owner",
    project: {
      OR: [
        { spacemarvelSubscriptionWorkspaceId: "team-1" },
        { spacemarvelSubscriptionWorkspaceId: null },
      ],
    },
  };

  it("a Dashboard team Owner maps the plan onto dub workspaces of that team (linking unlinked ones)", async () => {
    vi.stubEnv("SPACEMARVEL_PLAN_MAP", "business=enterprise,starter=business");
    const { prisma, profile } = await load();
    prisma.user.update.mockResolvedValue({});
    prisma.projectUsers.findMany.mockResolvedValue([
      { projectId: "p1" },
      { projectId: "p2" },
    ]);
    prisma.project.updateMany.mockResolvedValue({ count: 2 });

    await profile.syncSpaceMarvelPlanClaims("u1", {
      subscription_workspace_plan: "business",
      business_plan_lapsed: true,
      subscription_workspace_id: "team-1",
      role: "Owner",
    } as never);

    expect(prisma.projectUsers.findMany).toHaveBeenCalledWith({
      where: OWNED_FILTER,
      select: { projectId: true },
    });
    expect(prisma.project.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["p1", "p2"] },
        OR: [
          { spacemarvelSubscriptionWorkspaceId: "team-1" },
          { spacemarvelSubscriptionWorkspaceId: null },
        ],
      },
      data: {
        spacemarvelSubscriptionWorkspaceId: "team-1",
        plan: "enterprise",
        spacemarvelPlanLapsed: true,
      },
    });
  });

  it("leaves an unmapped plan unchanged but still updates lapsed and the link", async () => {
    vi.stubEnv("SPACEMARVEL_PLAN_MAP", "business=enterprise");
    const { prisma, profile } = await load();
    prisma.user.update.mockResolvedValue({});
    prisma.projectUsers.findMany.mockResolvedValue([{ projectId: "p1" }]);
    prisma.project.updateMany.mockResolvedValue({ count: 1 });

    await profile.syncSpaceMarvelPlanClaims("u1", {
      subscription_workspace_plan: "free",
      business_plan_lapsed: true,
      subscription_workspace_id: "team-1",
      role: "owner",
    } as never);

    expect(prisma.project.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          spacemarvelSubscriptionWorkspaceId: "team-1",
          spacemarvelPlanLapsed: true,
        },
      }),
    );
  });

  it("a member of a paid team (not Owner) never changes their own dub workspaces", async () => {
    vi.stubEnv("SPACEMARVEL_PLAN_MAP", "business=enterprise");
    const { prisma, profile } = await load();
    prisma.user.update.mockResolvedValue({});

    await profile.syncSpaceMarvelPlanClaims("u1", {
      subscription_workspace_plan: "business",
      subscription_workspace_id: "team-1",
      role: "Member",
    } as never);

    expect(prisma.projectUsers.findMany).not.toHaveBeenCalled();
    expect(prisma.project.updateMany).not.toHaveBeenCalled();
  });

  it("does nothing without the subscription_workspace_id, or when told not to map", async () => {
    vi.stubEnv("SPACEMARVEL_PLAN_MAP", "business=enterprise");
    const { prisma, profile } = await load();
    prisma.user.update.mockResolvedValue({});

    await profile.syncSpaceMarvelPlanClaims("u1", {
      subscription_workspace_plan: "business",
      role: "Owner",
    } as never);
    await profile.syncSpaceMarvelPlanClaims(
      "u1",
      {
        subscription_workspace_plan: "business",
        subscription_workspace_id: "team-1",
        role: "Owner",
      } as never,
      { mapWorkspaces: false },
    );

    expect(prisma.project.updateMany).not.toHaveBeenCalled();
  });
});
