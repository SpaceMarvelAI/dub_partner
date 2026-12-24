import { recordClick } from "@/lib/tinybird/record-click";
import { describe, expect, it, vi } from "vitest";

const set = vi.hoisted(() => vi.fn());

vi.mock("@/lib/upstash", () => ({ redis: { set } }));
vi.mock("@vercel/functions", () => ({
  waitUntil: vi.fn(),
  geolocation: vi.fn(),
  ipAddress: vi.fn(),
}));
vi.mock("@/lib/upstash/redis-streams/link-click-events", () => ({
  publishLinkClickEvent: vi.fn(),
}));
vi.mock("@/lib/upstash/redis-streams/workspace-click-events", () => ({
  publishWorkspaceClickEvent: vi.fn(),
}));

// the SpaceMarvel dashboard reports sales with Python's `requests`
const click = (trigger: string, country?: string) =>
  recordClick({
    country,
    req: new Request("https://partners.example/api/track/referral", {
      method: "POST",
      headers: { "user-agent": "python-requests/2.32.3" },
    }),
    clickId: "click_1",
    linkId: "link_1",
    domain: "example.com",
    key: "a",
    trigger,
    skipRatelimit: true,
    shouldCacheClickId: true,
  });

describe("recordClick bot filter", () => {
  it("records a referral code click sent from a server", async () => {
    await click("referral_code");
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("still drops the same user agent on a normal link click", async () => {
    set.mockClear();
    await click("link");
    expect(set).not.toHaveBeenCalled();
  });

  it("uses the buyer's country over the server's", async () => {
    const data = await click("referral_code", "IN");
    expect(data?.country).toBe("IN");
  });
});
