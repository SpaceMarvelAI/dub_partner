import {
  LIVE_SYNC_FOCUS_THROTTLE_MS,
  LIVE_SYNC_POLL_MS,
  startSpaceMarvelLiveSync,
} from "@/ui/auth/spacemarvel-live-sync";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-auth/react", () => ({ useSession: vi.fn() }));
vi.mock("swr", () => ({ mutate: vi.fn() }));

function fakeDoc() {
  const listeners = new Map<string, () => void>();
  return {
    hidden: false,
    addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
    fire: (type: string) => listeners.get(type)?.(),
    has: (type: string) => listeners.has(type),
  };
}

let clock = 0;
const now = () => clock;

beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

const advance = async (ms: number) => {
  clock += ms;
  await vi.advanceTimersByTimeAsync(ms);
};

describe("startSpaceMarvelLiveSync", () => {
  it("re-checks every 60 s and revalidates the profile", async () => {
    const doc = fakeDoc();
    const refreshSession = vi.fn().mockResolvedValue({ user: { id: "u1" } });
    const revalidateProfile = vi.fn().mockResolvedValue(undefined);
    const onSessionEnded = vi.fn();
    startSpaceMarvelLiveSync({ refreshSession, revalidateProfile, onSessionEnded, doc: doc as never, now });

    await advance(LIVE_SYNC_POLL_MS - 1);
    expect(refreshSession).not.toHaveBeenCalled();
    await advance(1);
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(revalidateProfile).toHaveBeenCalledTimes(1);
    expect(onSessionEnded).not.toHaveBeenCalled();
  });

  it("checks on tab focus, at most once per 30 s", async () => {
    const doc = fakeDoc();
    const refreshSession = vi.fn().mockResolvedValue({ user: { id: "u1" } });
    startSpaceMarvelLiveSync({ refreshSession, revalidateProfile: vi.fn(), onSessionEnded: vi.fn(), doc: doc as never, now });

    clock += LIVE_SYNC_FOCUS_THROTTLE_MS - 1;
    doc.fire("visibilitychange");
    expect(refreshSession).not.toHaveBeenCalled();

    clock += 1;
    doc.fire("visibilitychange");
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshSession).toHaveBeenCalledTimes(1);

    doc.fire("visibilitychange");
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it("skips hidden tabs", async () => {
    const doc = fakeDoc();
    doc.hidden = true;
    const refreshSession = vi.fn();
    startSpaceMarvelLiveSync({ refreshSession, revalidateProfile: vi.fn(), onSessionEnded: vi.fn(), doc: doc as never, now });
    await advance(LIVE_SYNC_POLL_MS * 2);
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it("sends an ended session to login", async () => {
    const doc = fakeDoc();
    const onSessionEnded = vi.fn();
    const revalidateProfile = vi.fn();
    startSpaceMarvelLiveSync({
      refreshSession: vi.fn().mockResolvedValue({ user: { id: undefined } }),
      revalidateProfile,
      onSessionEnded,
      doc: doc as never,
      now,
    });
    await advance(LIVE_SYNC_POLL_MS);
    expect(onSessionEnded).toHaveBeenCalledTimes(1);
    expect(revalidateProfile).not.toHaveBeenCalled();
  });

  it("treats a network error as not logged out, and cleans up", async () => {
    const doc = fakeDoc();
    const onSessionEnded = vi.fn();
    const refreshSession = vi.fn().mockRejectedValue(new Error("offline"));
    const stop = startSpaceMarvelLiveSync({ refreshSession, revalidateProfile: vi.fn(), onSessionEnded, doc: doc as never, now });
    await advance(LIVE_SYNC_POLL_MS);
    expect(onSessionEnded).not.toHaveBeenCalled();

    stop();
    expect(doc.has("visibilitychange")).toBe(false);
    await advance(LIVE_SYNC_POLL_MS * 2);
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });
});
