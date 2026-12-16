import { dashboardFetch } from "@/lib/auth/spacemarvel-tokens";
import { prisma } from "@/lib/prisma";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "../../app/api/user/route";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, withSession: (handler: any) => handler };
});

vi.mock("@/lib/auth/spacemarvel-tokens", () => ({
  dashboardFetch: vi.fn(),
}));

vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: {
      update: vi.fn(),
    },
  },
}));

vi.mock("@/lib/partners/sync-partner-identity", () => ({
  assertEmailAvailableForIdentitySync: vi.fn(),
  isImageReferencedByPartner: vi.fn(),
  requestSyncedEmailChange: vi.fn(),
  syncNameAndImageToPartner: vi.fn(),
}));

const patch = (body: unknown) =>
  (PATCH as any)({
    req: new Request("http://localhost/api/user", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    session: { user: { id: "user-1" } },
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(prisma.user.update).mockResolvedValue({ id: "user-1" } as any);
  vi.mocked(dashboardFetch).mockResolvedValue(
    new Response(null, { status: 200 }),
  );
});

describe("PATCH /api/user - SpaceMarvel profile push-back", () => {
  it("saves locally and pushes the same fields to the dashboard", async () => {
    const response = await patch({ phone: "+91 98765 43210", bio: "Hello" });

    expect(response.status).toBe(200);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          phone: "+91 98765 43210",
          bio: "Hello",
        }),
      }),
    );

    const [userId, path, init] = vi.mocked(dashboardFetch).mock.calls[0];
    expect(userId).toBe("user-1");
    expect(path).toBe("/api/v1/users/me/profile/");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body))).toEqual({
      phone: "+91 98765 43210",
      bio: "Hello",
    });
  });

  it("does not push when no SpaceMarvel profile field changed", async () => {
    await patch({ name: "New Name" });

    expect(dashboardFetch).not.toHaveBeenCalled();
  });

  it("swallows dashboard failures and still returns the local save", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    vi.mocked(dashboardFetch).mockRejectedValue(new Error("dashboard down"));

    const response = await patch({ employer: "SpaceMarvel" });

    expect(response.status).toBe(200);
    expect(prisma.user.update).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
