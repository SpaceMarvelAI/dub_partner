import {
  fetchSpaceMarvelUserinfo,
  syncSpaceMarvelUserProfile,
  verifySpaceMarvelSyncToken,
} from "@/lib/auth/spacemarvel-profile";
import { getSpaceMarvelAccessToken } from "@/lib/auth/spacemarvel-tokens";
import { prisma } from "@/lib/prisma";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../../app/api/spacemarvel/profile-sync/route";

vi.mock("@/lib/auth/spacemarvel-profile", () => ({
  verifySpaceMarvelSyncToken: vi.fn(),
  fetchSpaceMarvelUserinfo: vi.fn(),
  syncSpaceMarvelUserProfile: vi.fn(),
}));

vi.mock("@/lib/auth/spacemarvel-tokens", () => ({
  getSpaceMarvelAccessToken: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    account: {
      findFirst: vi.fn(),
    },
  },
}));

const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost:8888/api/spacemarvel/profile-sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/spacemarvel/profile-sync", () => {
  it("rejects a request without a sync_token", async () => {
    const response = await post({});

    expect(response.status).toBe(400);
  });

  it("rejects an invalid sync token", async () => {
    vi.mocked(verifySpaceMarvelSyncToken).mockRejectedValue(
      new Error("bad token"),
    );

    const response = await post({ sync_token: "bad" });

    expect(response.status).toBe(401);
  });

  it("ignores kinds that dub does not mirror", async () => {
    vi.mocked(verifySpaceMarvelSyncToken).mockResolvedValue({
      sub: "dashboard-sub",
      kind: "onboarding",
    });

    const response = await post({ sync_token: "token" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ignored" });
    expect(prisma.account.findFirst).not.toHaveBeenCalled();
  });

  it("no-ops for an unknown dashboard user", async () => {
    vi.mocked(verifySpaceMarvelSyncToken).mockResolvedValue({
      sub: "unknown",
      kind: "profile",
    });
    vi.mocked(prisma.account.findFirst).mockResolvedValue(null);

    const response = await post({ sync_token: "token" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ignored" });
    expect(getSpaceMarvelAccessToken).not.toHaveBeenCalled();
  });

  it("no-ops when the user has no stored dashboard token", async () => {
    vi.mocked(verifySpaceMarvelSyncToken).mockResolvedValue({
      sub: "dashboard-sub",
      kind: "profile",
    });
    vi.mocked(prisma.account.findFirst).mockResolvedValue({
      userId: "user-1",
    } as never);
    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue(null);

    const response = await post({ sync_token: "token" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "ignored" });
  });

  it("pulls userinfo and syncs the profile", async () => {
    vi.mocked(verifySpaceMarvelSyncToken).mockResolvedValue({
      sub: "dashboard-sub",
      kind: "profile",
    });
    vi.mocked(prisma.account.findFirst).mockResolvedValue({
      userId: "user-1",
    } as never);
    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue("dot-token");
    vi.mocked(fetchSpaceMarvelUserinfo).mockResolvedValue({
      full_name: "New Name",
      picture: "https://bucket.s3.amazonaws.com/a.png",
    });
    vi.mocked(syncSpaceMarvelUserProfile).mockResolvedValue({
      name: "New Name",
      image: "https://r2.example/avatars/user-1/tag",
      phone: "+91 98765 43210",
      bio: "A short bio",
    });

    const response = await post({ sync_token: "token" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      status: "synced",
      fields: ["name", "image", "phone", "bio"],
    });
    expect(fetchSpaceMarvelUserinfo).toHaveBeenCalledWith("dot-token");
    expect(syncSpaceMarvelUserProfile).toHaveBeenCalledWith("user-1", {
      full_name: "New Name",
      picture: "https://bucket.s3.amazonaws.com/a.png",
    });
  });

  it("reports an error when userinfo cannot be fetched", async () => {
    vi.mocked(verifySpaceMarvelSyncToken).mockResolvedValue({
      sub: "dashboard-sub",
      kind: "profile",
    });
    vi.mocked(prisma.account.findFirst).mockResolvedValue({
      userId: "user-1",
    } as never);
    vi.mocked(getSpaceMarvelAccessToken).mockResolvedValue("dot-token");
    vi.mocked(fetchSpaceMarvelUserinfo).mockResolvedValue(null);

    const response = await post({ sync_token: "token" });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ status: "error" });
    expect(syncSpaceMarvelUserProfile).not.toHaveBeenCalled();
  });
});
