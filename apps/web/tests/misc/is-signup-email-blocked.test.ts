import { isSignupEmailBlocked } from "@/lib/auth/is-signup-email-blocked";
import { getEmailDomainBlockFlags } from "@/lib/email/get-email-domain-block-flags";
import { prisma } from "@/lib/prisma";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/email/get-email-domain-block-flags", () => ({
  getEmailDomainBlockFlags: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    partner: { findUnique: vi.fn() },
    programApplication: { findFirst: vi.fn() },
  },
}));

const flagsMock = vi.mocked(getEmailDomainBlockFlags);
const partnerMock = vi.mocked(prisma.partner.findUnique);
const applicationMock = vi.mocked(prisma.programApplication.findFirst);

const noExistingRelationship = () => {
  partnerMock.mockResolvedValue(null as any);
  applicationMock.mockResolvedValue(null as any);
};

describe("isSignupEmailBlocked (DP-7.2)", () => {
  beforeEach(() => {
    flagsMock.mockReset();
    partnerMock.mockReset();
    applicationMock.mockReset();
  });

  it("blocks a disposable domain", async () => {
    flagsMock.mockResolvedValue({
      isDisposable: true,
      matchesBlockedTerms: false,
    });
    noExistingRelationship();

    await expect(isSignupEmailBlocked("someone@tempmail.com")).resolves.toBe(
      true,
    );
  });

  it("blocks a domain matching a blocked term", async () => {
    flagsMock.mockResolvedValue({
      isDisposable: false,
      matchesBlockedTerms: true,
    });
    noExistingRelationship();

    await expect(isSignupEmailBlocked("someone@spammy.biz")).resolves.toBe(
      true,
    );
  });

  it("allows an ordinary domain, and does not hit the database for it", async () => {
    flagsMock.mockResolvedValue({
      isDisposable: false,
      matchesBlockedTerms: false,
    });
    noExistingRelationship();

    await expect(isSignupEmailBlocked("someone@acme.com")).resolves.toBe(false);
    expect(partnerMock).not.toHaveBeenCalled();
    expect(applicationMock).not.toHaveBeenCalled();
  });

  it("allows a disposable domain when the address already has a partner account", async () => {
    flagsMock.mockResolvedValue({
      isDisposable: true,
      matchesBlockedTerms: false,
    });
    partnerMock.mockResolvedValue({ id: "pn_1" } as any);
    applicationMock.mockResolvedValue(null as any);

    await expect(isSignupEmailBlocked("partner@tempmail.com")).resolves.toBe(
      false,
    );
  });

  it("allows a disposable domain when the address has a program application", async () => {
    flagsMock.mockResolvedValue({
      isDisposable: true,
      matchesBlockedTerms: false,
    });
    partnerMock.mockResolvedValue(null as any);
    applicationMock.mockResolvedValue({ id: "app_1" } as any);

    await expect(isSignupEmailBlocked("applicant@tempmail.com")).resolves.toBe(
      false,
    );
  });

  it("FAILS OPEN when the block-flag lookup throws", async () => {
    flagsMock.mockRejectedValue(new Error("redis unreachable"));
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    await expect(isSignupEmailBlocked("someone@tempmail.com")).resolves.toBe(
      false,
    );
    expect(consoleError).toHaveBeenCalled();

    consoleError.mockRestore();
  });

  it("FAILS OPEN when the database lookup throws", async () => {
    flagsMock.mockResolvedValue({
      isDisposable: true,
      matchesBlockedTerms: false,
    });
    partnerMock.mockRejectedValue(new Error("db unreachable"));
    applicationMock.mockResolvedValue(null as any);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    await expect(isSignupEmailBlocked("someone@tempmail.com")).resolves.toBe(
      false,
    );

    consoleError.mockRestore();
  });
});
