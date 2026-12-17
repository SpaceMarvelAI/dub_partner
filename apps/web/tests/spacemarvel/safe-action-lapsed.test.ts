import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma", () => ({ prisma: { project: { findUnique: vi.fn() } } }));
vi.mock("@/lib/auth", () => ({ getSession: vi.fn() }));
vi.mock("@/lib/axiom/server", () => ({ logger: { error: vi.fn(), flush: vi.fn() } }));
vi.mock("next/server", () => ({ after: vi.fn() }));

const workspace = (lapsed: boolean) => ({
  id: "ws_1",
  plan: "enterprise",
  spacemarvelPlanLapsed: lapsed,
  users: [{ role: "owner", workspacePreferences: null }],
});

async function setup(lapsed: boolean) {
  vi.resetModules();
  const { prisma } = await import("@/lib/prisma");
  const { getSession } = await import("@/lib/auth");
  vi.mocked(getSession).mockResolvedValue({ user: { id: "u1" } } as never);
  vi.mocked(prisma.project.findUnique).mockResolvedValue(workspace(lapsed) as never);
  const { authActionClient } = await import("@/lib/actions/safe-action");
  return authActionClient.action(async () => "saved");
}

beforeEach(() => {
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("authActionClient lapsed-plan guard", () => {
  it("refuses actions on a lapsed workspace when plan mapping is on", async () => {
    vi.stubEnv("SPACEMARVEL_PLAN_MAP", "business=enterprise");
    const run = await setup(true);
    const result = await run({ workspaceId: "ws_1" } as never);
    expect(result?.data).toBeUndefined();
    expect(String(result?.serverError)).toContain("plan_lapsed");
  });

  it("allows actions on a paid workspace", async () => {
    vi.stubEnv("SPACEMARVEL_PLAN_MAP", "business=enterprise");
    const run = await setup(false);
    expect((await run({ workspaceId: "ws_1" } as never))?.data).toBe("saved");
  });

  it("never blocks while plan mapping is off", async () => {
    const run = await setup(true);
    expect((await run({ workspaceId: "ws_1" } as never))?.data).toBe("saved");
  });
});
