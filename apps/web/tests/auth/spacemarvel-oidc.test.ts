import {
  mapSpaceMarvelProfile,
  sanitizeReturnTo,
} from "@/lib/auth/spacemarvel-oidc";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("sanitizeReturnTo", () => {
  it("defaults to / when nothing is provided", () => {
    expect(sanitizeReturnTo(undefined)).toBe("/");
    expect(sanitizeReturnTo(null)).toBe("/");
    expect(sanitizeReturnTo("")).toBe("/");
  });

  it("allows same-origin paths with query and hash", () => {
    expect(sanitizeReturnTo("/")).toBe("/");
    expect(sanitizeReturnTo("/links?page=2")).toBe("/links?page=2");
    expect(sanitizeReturnTo("/links#top")).toBe("/links#top");
    expect(sanitizeReturnTo("/settings/workspace?tab=billing#plan")).toBe(
      "/settings/workspace?tab=billing#plan",
    );
  });

  it("rejects absolute and protocol-relative URLs", () => {
    expect(sanitizeReturnTo("https://evil.com")).toBe("/");
    expect(sanitizeReturnTo("http://evil.com/path")).toBe("/");
    expect(sanitizeReturnTo("//evil.com")).toBe("/");
    expect(sanitizeReturnTo("//evil.com/path?x=1")).toBe("/");
  });

  it("rejects backslash tricks that browsers treat as //", () => {
    expect(sanitizeReturnTo("/\\evil.com")).toBe("/");
    expect(sanitizeReturnTo("\\\\evil.com")).toBe("/");
  });

  it("rejects non-http schemes", () => {
    expect(sanitizeReturnTo("javascript:alert(1)")).toBe("/");
    expect(sanitizeReturnTo("data:text/html,<script>alert(1)</script>")).toBe(
      "/",
    );
  });

  it("honours a custom fallback", () => {
    expect(sanitizeReturnTo("https://evil.com", "/login")).toBe("/login");
  });
});

describe("mapSpaceMarvelProfile", () => {
  it("maps standard OIDC claims", () => {
    expect(
      mapSpaceMarvelProfile({
        sub: "user_123",
        email: "person@spacemarvel.ai",
        name: "Person Name",
        picture: "https://example.com/avatar.png",
      }),
    ).toEqual({
      id: "user_123",
      name: "Person Name",
      email: "person@spacemarvel.ai",
      image: "https://example.com/avatar.png",
    });
  });

  it("falls back to given_name + family_name for the name", () => {
    expect(
      mapSpaceMarvelProfile({
        sub: "user_123",
        email: "person@spacemarvel.ai",
        given_name: "Person",
        family_name: "Name",
      }),
    ).toMatchObject({ name: "Person Name" });
  });

  it("falls back to the email when no name is present", () => {
    expect(
      mapSpaceMarvelProfile({
        sub: "user_123",
        email: "person@spacemarvel.ai",
      }),
    ).toMatchObject({ name: "person@spacemarvel.ai", image: null });
  });

  it("uses the email as id when sub is missing", () => {
    expect(
      mapSpaceMarvelProfile({ email: "person@spacemarvel.ai" }),
    ).toMatchObject({ id: "person@spacemarvel.ai" });
  });

  it("trims the email", () => {
    expect(
      mapSpaceMarvelProfile({
        sub: "user_123",
        email: "  person@spacemarvel.ai  ",
      }).email,
    ).toBe("person@spacemarvel.ai");
  });

  it("throws when the email claim is missing", () => {
    expect(() => mapSpaceMarvelProfile({ sub: "user_123" })).toThrow(
      /missing an email address/,
    );
  });
});

describe("spaceMarvelProvider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("is registered when the required env vars are set", async () => {
    vi.stubEnv("SPACEMARVEL_OIDC_ISSUER", "https://dashboard.example/o/");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_ID", "client-id");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_SECRET", "client-secret");
    vi.resetModules();

    const mod = await import("@/lib/auth/spacemarvel-oidc");

    expect(mod.isSpaceMarvelOidcConfigured).toBe(true);
    expect(mod.spaceMarvelProvider).toMatchObject({
      id: "spacemarvel",
      name: "SpaceMarvel",
      type: "oauth",
      clientId: "client-id",
      clientSecret: "client-secret",
      wellKnown: "https://dashboard.example/o/.well-known/openid-configuration",
      authorization: { params: { scope: "openid profile email" } },
      checks: ["pkce", "state", "nonce"],
    });
  });

  it("honours the well-known and scopes overrides", async () => {
    vi.stubEnv("SPACEMARVEL_OIDC_ISSUER", "https://dashboard.example/o");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_ID", "client-id");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_SECRET", "client-secret");
    vi.stubEnv(
      "SPACEMARVEL_OIDC_WELL_KNOWN",
      "https://dashboard.example/custom/.well-known/openid-configuration",
    );
    vi.stubEnv("SPACEMARVEL_OIDC_SCOPES", "openid email offline_access");
    vi.resetModules();

    const mod = await import("@/lib/auth/spacemarvel-oidc");

    expect(mod.spaceMarvelProvider).toMatchObject({
      wellKnown:
        "https://dashboard.example/custom/.well-known/openid-configuration",
      authorization: { params: { scope: "openid email offline_access" } },
    });
  });
});

describe("GET /api/auth/sso/oidc/login", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  const configure = () => {
    vi.stubEnv("SPACEMARVEL_OIDC_ISSUER", "https://dashboard.example/o");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_ID", "client-id");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_SECRET", "client-secret");
    vi.resetModules();
  };

  it("returns 404 when SpaceMarvel SSO is not configured", async () => {
    vi.stubEnv("SPACEMARVEL_OIDC_ISSUER", "");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_ID", "");
    vi.stubEnv("SPACEMARVEL_OIDC_CLIENT_SECRET", "");
    vi.resetModules();

    const { GET } = await import("../../app/api/auth/sso/oidc/login/route");
    const res = GET(
      new NextRequest(
        "http://localhost:8888/api/auth/sso/oidc/login?return_to=/links",
      ),
    );

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toEqual({
      error: "SpaceMarvel SSO is not configured.",
    });
  });

  it("redirects into NextAuth with a sanitized callbackUrl", async () => {
    configure();

    const { GET } = await import("../../app/api/auth/sso/oidc/login/route");
    const res = GET(
      new NextRequest(
        "http://localhost:8888/api/auth/sso/oidc/login?return_to=//evil.com",
      ),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://localhost:8888/api/auth/signin/spacemarvel?callbackUrl=%2F",
    );
  });

  it("preserves a valid same-origin return_to", async () => {
    configure();

    const { GET } = await import("../../app/api/auth/sso/oidc/login/route");
    const res = GET(
      new NextRequest(
        "http://localhost:8888/api/auth/sso/oidc/login?return_to=%2Flinks%3Fpage%3D2",
      ),
    );

    expect(res.headers.get("location")).toBe(
      "http://localhost:8888/api/auth/signin/spacemarvel?callbackUrl=%2Flinks%3Fpage%3D2",
    );
  });
});
