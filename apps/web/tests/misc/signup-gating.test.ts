import { afterEach, describe, expect, it } from "vitest";
import { isEmailAllowedToSignup } from "@/lib/auth/signup-gating";

describe("signup gating (DP-18.1)", () => {
  afterEach(() => {
    delete process.env.SIGNUP_GATING_ENABLED;
    delete process.env.SIGNUP_ALLOWLIST;
  });

  it("allows everyone when the flag is off", () => {
    expect(isEmailAllowedToSignup("x@y.com")).toBe(true);
  });

  it("blocks non-allowlisted emails when on", () => {
    process.env.SIGNUP_GATING_ENABLED = "true";
    expect(isEmailAllowedToSignup("x@y.com")).toBe(false);
  });

  it("allows listed addresses and domains", () => {
    process.env.SIGNUP_GATING_ENABLED = "true";
    process.env.SIGNUP_ALLOWLIST = "a@b.com, @acme.com";
    expect(isEmailAllowedToSignup("A@b.com")).toBe(true);
    expect(isEmailAllowedToSignup("z@acme.com")).toBe(true);
    expect(isEmailAllowedToSignup("z@evil.com")).toBe(false);
  });
});
