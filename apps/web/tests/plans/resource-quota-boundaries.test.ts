import { isAtQuota, wouldExceedQuota } from "@/lib/api/quota-checks";
import { throwIfPartnersLimitExceeded } from "@/lib/partners/throw-if-partners-limit-exceeded";
import { describe, expect, it, vi } from "vitest";

// partners check imports DubApiError (errors.ts -> "server-only")
vi.mock("server-only", () => ({}));

const LIMIT = 5;

// domains, tags, folders and groups all block creation once usage reaches the limit
describe.each(["domains", "tags", "folders", "groups"])(
  "%s quota (blocks at the limit)",
  () => {
    it("allows limit - 1", () => expect(isAtQuota(LIMIT - 1, LIMIT)).toBe(false));
    it("blocks at limit", () => expect(isAtQuota(LIMIT, LIMIT)).toBe(true));
    it("blocks over limit", () => expect(isAtQuota(LIMIT + 1, LIMIT)).toBe(true));
    it("blocks everything when the limit is 0", () =>
      expect(isAtQuota(0, 0)).toBe(true));
  },
);

describe("users (seats) quota: usage + pending invites + new invites", () => {
  it("allows filling the last seat (limit - 1 used, adding 1)", () =>
    expect(wouldExceedQuota(LIMIT - 1, 1, LIMIT)).toBe(false));
  it("allows exactly reaching the limit", () =>
    expect(wouldExceedQuota(LIMIT, 0, LIMIT)).toBe(false));
  it("blocks adding one past the limit", () =>
    expect(wouldExceedQuota(LIMIT, 1, LIMIT)).toBe(true));
  it("blocks a batch that overshoots the limit", () =>
    expect(wouldExceedQuota(LIMIT - 1, 2, LIMIT)).toBe(true));
});

describe("partners quota (blocks only when enrollments would go over)", () => {
  const run = (partnersUsage: number, additionalEnrollments = 1) =>
    throwIfPartnersLimitExceeded({
      partnersUsage,
      partnersLimit: LIMIT,
      additionalEnrollments,
      trialEndsAt: null,
    });

  it("allows limit - 1", () => expect(() => run(LIMIT - 1)).not.toThrow());
  it("blocks at limit", () => expect(() => run(LIMIT)).toThrow(/limit/));
  it("blocks over limit", () => expect(() => run(LIMIT + 1)).toThrow());
  it("blocks a batch that overshoots", () =>
    expect(() => run(LIMIT - 1, 2)).toThrow());
});
