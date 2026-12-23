import { getTrustedAuthOrigin } from "@/lib/auth/trusted-auth-origin";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("getTrustedAuthOrigin", () => {
  beforeEach(() => {
    vi.stubEnv("NEXTAUTH_URL", "https://partners.example.com");
    vi.stubEnv("NEXT_PUBLIC_ADMIN_DOMAIN", "https://admin.example.com");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the admin host", () => {
    expect(getTrustedAuthOrigin("admin.example.com").origin).toBe(
      "https://admin.example.com",
    );
  });

  it.each([
    "partners.example.com",
    "portal.example.com",
    "evil.test",
    "admin.example.com.evil.test",
    "127.0.0.1:3000",
    null,
  ])("sends %s to the app", (host) => {
    expect(getTrustedAuthOrigin(host).origin).toBe(
      "https://partners.example.com",
    );
  });
});
