import { afterEach, describe, expect, it, vi } from "vitest";

// spacemarvel-oidc reads its env at import time, so each case sets env and re-imports.
async function loadRoute(env: Record<string, string | undefined>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) {
      vi.stubEnv(key, "");
    } else {
      vi.stubEnv(key, value);
    }
  }
  return import("../../app/api/auth/sso/oidc/logout/route");
}

describe("GET /api/auth/sso/oidc/logout", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("sends the browser to the dashboard logout, returning to dub's /login", async () => {
    const { GET } = await loadRoute({
      SPACEMARVEL_OIDC_ISSUER: "https://dashboard.example.com/o/",
      SPACEMARVEL_OIDC_CLIENT_ID: "dub-client",
      NEXTAUTH_URL: "https://partners.example.com/",
    });

    const res = GET();
    const location = new URL(res.headers.get("location")!);

    expect(res.status).toBe(307);
    expect(location.origin + location.pathname).toBe(
      "https://dashboard.example.com/o/logout/",
    );
    expect(location.searchParams.get("client_id")).toBe("dub-client");
    expect(location.searchParams.get("post_logout_redirect_uri")).toBe(
      "https://partners.example.com/login",
    );
  });

  it("falls back to dub's own /login when SpaceMarvel SSO is not configured", async () => {
    const { GET } = await loadRoute({
      SPACEMARVEL_OIDC_ISSUER: undefined,
      SPACEMARVEL_OIDC_CLIENT_ID: undefined,
      NEXTAUTH_URL: "https://partners.example.com",
    });

    const res = GET();

    expect(res.headers.get("location")).toBe(
      "https://partners.example.com/login",
    );
  });
});
