import { getTrustedAuthOrigin } from "@/lib/auth/trusted-auth-origin";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("getTrustedAuthOrigin", () => {
  beforeEach(() => {
    vi.stubEnv("NEXTAUTH_URL", "https://partners.example.com");
    vi.stubEnv("NEXT_PUBLIC_ADMIN_DOMAIN", "https://admin.example.com");
    vi.stubEnv("NEXT_PUBLIC_PARTNERS_DOMAIN", "https://portal.example.com");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["admin.example.com", "portal.example.com"])("keeps %s", (host) => {
    expect(getTrustedAuthOrigin(host).origin).toBe(`https://${host}`);
  });

  it.each([
    "partners.example.com",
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
