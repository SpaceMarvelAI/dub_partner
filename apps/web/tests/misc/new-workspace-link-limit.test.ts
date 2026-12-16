import { describe, expect, it, vi } from "vitest";

// the module under test imports errors.ts ("server-only") and the Upstash client
vi.mock("server-only", () => ({}));
vi.mock("@/lib/upstash", () => ({ ratelimit: vi.fn() }));

import { isNewUnverifiedWorkspace } from "@/lib/api/links/new-workspace-link-limit";

const daysAgo = (d: number) => new Date(Date.now() - d * 86400000);

describe("isNewUnverifiedWorkspace (DP-7.3)", () => {
  it("flags young free workspaces", () => {
    expect(isNewUnverifiedWorkspace({ plan: "free", createdAt: daysAgo(1) })).toBe(true);
  });
  it("exempts old or paid workspaces", () => {
    expect(isNewUnverifiedWorkspace({ plan: "free", createdAt: daysAgo(30) })).toBe(false);
    expect(isNewUnverifiedWorkspace({ plan: "pro", createdAt: daysAgo(1) })).toBe(false);
  });
});
