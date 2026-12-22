import { describe, expect, it, vi } from "vitest";

const update = vi.fn(async ({ data }: any) => ({ id: "l1", ...data }));
const cacheSet = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    link: { update: (args: any) => update(args) },
    project: { findUnique: vi.fn(async () => null) },
  },
}));
vi.mock("@/lib/api/links/cache", () => ({
  linkCache: { set: (l: any) => cacheSet(l) },
}));
vi.mock("@dub/email", () => ({ sendBatchEmail: vi.fn() }));
vi.mock("@dub/email/templates/link-quarantined", () => ({ default: vi.fn() }));

import { quarantineLink, reinstateLink } from "@/lib/api/links/quarantine";

describe("link quarantine (DP-4.3)", () => {
  it("quarantines a link and refreshes the redirect cache", async () => {
    await quarantineLink({ id: "l1", projectId: null } as any, ["MALWARE"]);
    expect(update.mock.calls[0][0].data.quarantineReason).toBe("MALWARE");
    expect(update.mock.calls[0][0].data.quarantinedAt).toBeInstanceOf(Date);
    expect(cacheSet).toHaveBeenCalledTimes(1);
  });

  it("is a no-op for an already quarantined link", async () => {
    update.mockClear();
    await quarantineLink({ id: "l1", quarantinedAt: new Date() } as any, ["X"]);
    expect(update).not.toHaveBeenCalled();
  });

  it("reinstate clears the quarantine", async () => {
    await reinstateLink({ id: "l1" } as any);
    const { data } = update.mock.calls.at(-1)![0];
    expect(data.quarantinedAt).toBeNull();
    expect(data.quarantineReason).toBeNull();
  });
});
