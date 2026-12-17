import { beforeEach, describe, expect, it, vi } from "vitest";
import { vercelProvider } from "@/lib/api/domains/provider/vercel";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  addDomainToVercel: vi.fn(),
  removeDomainFromVercel: vi.fn(),
  getDomainResponse: vi.fn(),
  getConfigResponse: vi.fn(),
  verifyDomain: vi.fn(),
  verifyDomainWithRetry: vi.fn(),
}));

vi.mock("@/lib/api/domains/add-domain-vercel", () => ({
  addDomainToVercel: mocks.addDomainToVercel,
}));
vi.mock("@/lib/api/domains/remove-domain-vercel", () => ({
  removeDomainFromVercel: mocks.removeDomainFromVercel,
}));
vi.mock("@/lib/api/domains/get-domain-response", () => ({
  getDomainResponse: mocks.getDomainResponse,
}));
vi.mock("@/lib/api/domains/get-config-response", () => ({
  getConfigResponse: mocks.getConfigResponse,
}));
vi.mock("@/lib/api/domains/verify-domain", () => ({
  verifyDomain: mocks.verifyDomain,
  verifyDomainWithRetry: mocks.verifyDomainWithRetry,
}));

describe("vercelProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("delegates attach/detach/verify to the existing helpers", async () => {
    mocks.addDomainToVercel.mockResolvedValue({ ok: 1 });
    mocks.removeDomainFromVercel.mockResolvedValue({ ok: 2 });
    mocks.verifyDomain.mockResolvedValue({ verified: true });
    mocks.verifyDomainWithRetry.mockResolvedValue({ verified: true });

    expect(await vercelProvider.attach("a.com", { redirectToApex: true })).toEqual({
      ok: 1,
    });
    expect(mocks.addDomainToVercel).toHaveBeenCalledWith("a.com", {
      redirectToApex: true,
    });
    expect(await vercelProvider.detach("a.com")).toEqual({ ok: 2 });
    expect(mocks.removeDomainFromVercel).toHaveBeenCalledWith("a.com");
    await vercelProvider.requestVerification("a.com");
    expect(mocks.verifyDomain).toHaveBeenCalledWith("a.com");
    await vercelProvider.requestVerificationWithRetry("a.com", { attempts: 2 });
    expect(mocks.verifyDomainWithRetry).toHaveBeenCalledWith("a.com", {
      attempts: 2,
    });
  });

  it("derives a split status from domain and config responses", async () => {
    mocks.getDomainResponse.mockResolvedValue({ verified: true });
    mocks.getConfigResponse.mockResolvedValue({ misconfigured: true });
    expect(await vercelProvider.getStatus("a.com")).toEqual({
      exists: true,
      ownershipVerified: true,
      dnsMisconfigured: true,
      certificate: "none",
    });
  });

  it("reports not_found as non-existent", async () => {
    mocks.getDomainResponse.mockResolvedValue({
      error: { code: "not_found" },
    });
    mocks.getConfigResponse.mockResolvedValue({ misconfigured: true });
    const s = await vercelProvider.getStatus("a.com");
    expect(s.exists).toBe(false);
    expect(s.ownershipVerified).toBe(false);
  });
});
