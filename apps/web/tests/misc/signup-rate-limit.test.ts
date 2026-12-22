import { beforeEach, describe, expect, it, vi } from "vitest";

// vi.mock factories are hoisted, so the shared mock must be created with vi.hoisted
const { assertRateLimit } = vi.hoisted(() => ({ assertRateLimit: vi.fn() }));
vi.mock("@/lib/upstash/assert-rate-limit", () => ({ assertRateLimit }));
vi.mock("@/lib/api/utils/get-ip", () => ({ getIP: async () => "1.2.3.4" }));

import {
  SIGNUP_DOMAIN_POLICY,
  SIGNUP_IP_POLICY,
  isSignupRateLimited,
} from "@/lib/auth/signup-rate-limit";

describe("signup rate limit (DP-7.1)", () => {
  // braces matter: returning the mock would make vitest call it as a cleanup hook
  beforeEach(() => {
    assertRateLimit.mockReset();
  });

  it("checks IP and domain for a company email", async () => {
    expect(await isSignupRateLimited("a@acme.com")).toBe(false);
    expect(assertRateLimit).toHaveBeenCalledWith({
      policy: SIGNUP_IP_POLICY,
      identifier: "1.2.3.4",
    });
    expect(assertRateLimit).toHaveBeenCalledWith({
      policy: SIGNUP_DOMAIN_POLICY,
      identifier: "acme.com",
    });
  });

  it("skips the domain cap for generic providers", async () => {
    await isSignupRateLimited("a@proton.me");
    expect(assertRateLimit).toHaveBeenCalledTimes(1);
  });

  it("returns true when throttled", async () => {
    assertRateLimit.mockImplementation(async () => {
      throw { code: "rate_limit_exceeded" };
    });
    expect(await isSignupRateLimited("a@acme.com")).toBe(true);
  });

  it("fails open on other errors", async () => {
    assertRateLimit.mockImplementation(async () => {
      throw new Error("redis down");
    });
    expect(await isSignupRateLimited("a@acme.com")).toBe(false);
  });
});
