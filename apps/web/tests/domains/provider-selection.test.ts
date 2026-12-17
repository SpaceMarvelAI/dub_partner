import { afterEach, describe, expect, it, vi } from "vitest";
import { getCustomDomainProvider } from "@/lib/api/domains/provider";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/domains/provider/vercel", () => ({
  vercelProvider: { name: "vercel" },
}));
vi.mock("@/lib/api/domains/provider/cloudfront", () => ({
  cloudfrontProvider: { name: "cloudfront" },
}));

describe("getCustomDomainProvider", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("defaults to vercel when unset", () => {
    vi.stubEnv("CUSTOM_DOMAIN_PROVIDER", "");
    expect(getCustomDomainProvider().name).toBe("vercel");
  });

  it("selects vercel explicitly", () => {
    vi.stubEnv("CUSTOM_DOMAIN_PROVIDER", "vercel");
    expect(getCustomDomainProvider().name).toBe("vercel");
  });

  it("selects cloudfront", () => {
    vi.stubEnv("CUSTOM_DOMAIN_PROVIDER", "cloudfront");
    expect(getCustomDomainProvider().name).toBe("cloudfront");
  });

  it("falls back to vercel on unknown values", () => {
    vi.stubEnv("CUSTOM_DOMAIN_PROVIDER", "nope");
    expect(getCustomDomainProvider().name).toBe("vercel");
  });
});
