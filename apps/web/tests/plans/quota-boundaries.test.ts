import {
  throwIfAIUsageExceeded,
  throwIfClicksUsageExceeded,
  throwIfLinksUsageExceeded,
} from "@/lib/api/links/usage-checks";
import { WorkspaceWithUsers } from "@/lib/types";
import { getPlanDetails } from "@dub/utils";
import { describe, expect, it, vi } from "vitest";

// usage-checks imports the Prisma client; these checks are pure so stub it out.
// vi.mock is hoisted above the imports, so the static import above is safe.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
// usage-checks pulls in errors.ts, which imports "server-only"
vi.mock("server-only", () => ({}));

const ws = (overrides: Partial<WorkspaceWithUsers>) =>
  ({ plan: "free", planPeriod: null, ...overrides }) as WorkspaceWithUsers;

const free = getPlanDetails({ plan: "free" }).limits;

describe("links limit (blocks at the limit)", () => {
  const limit = free.links;
  const run = (linksUsage: number) =>
    throwIfLinksUsageExceeded(ws({ linksUsage, linksLimit: limit }));

  it("allows limit - 1", () => expect(() => run(limit - 1)).not.toThrow());
  it("blocks at limit", () => expect(() => run(limit)).toThrow(/limit of/));
  it("blocks over limit", () => expect(() => run(limit + 1)).toThrow());
  it("never blocks enterprise", () =>
    expect(() =>
      throwIfLinksUsageExceeded(
        ws({ plan: "enterprise", linksUsage: limit + 1, linksLimit: limit }),
      ),
    ).not.toThrow());
});

describe("clicks limit (blocks only once over the limit)", () => {
  const limit = free.clicks;
  const run = (usage: number) =>
    throwIfClicksUsageExceeded(ws({ usage, usageLimit: limit }));

  it("allows limit - 1", () => expect(() => run(limit - 1)).not.toThrow());
  it("allows at limit", () => expect(() => run(limit)).not.toThrow());
  it("blocks over limit", () => expect(() => run(limit + 1)).toThrow());
});

describe("AI limit (blocks at the limit)", () => {
  const limit = free.ai;
  const run = (aiUsage: number) =>
    throwIfAIUsageExceeded(ws({ aiUsage, aiLimit: limit }));

  it("allows limit - 1", () => expect(() => run(limit - 1)).not.toThrow());
  it("blocks at limit", () => expect(() => run(limit)).toThrow());
  it("blocks over limit", () => expect(() => run(limit + 1)).toThrow());
});

describe("Free tier constants match the schema defaults", () => {
  it("has the agreed Free limits", () => {
    expect(free).toMatchObject({
      links: 25,
      clicks: 1_000,
      domains: 3,
      users: 1,
      partners: 0,
    });
  });
});
