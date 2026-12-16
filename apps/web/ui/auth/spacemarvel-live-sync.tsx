"use client";

import { useSession } from "next-auth/react";
import { useEffect } from "react";
import { mutate } from "swr";

export const LIVE_SYNC_POLL_MS = 60_000;
export const LIVE_SYNC_FOCUS_THROTTLE_MS = 30_000;

type VisibilityDoc = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/**
 * Keep an open tab in step with the SpaceMarvel Dashboard, the same way Orbits does: re-check every
 * 60 s and on tab focus (throttled to 30 s). `refreshSession` re-reads name/avatar from the DB (the
 * Dashboard's profile-sync ping already saved them) and runs the single-logout check; returning no
 * user id means the session ended. Returns a cleanup function.
 */
export function startSpaceMarvelLiveSync({
  refreshSession,
  revalidateProfile,
  onSessionEnded,
  doc = document,
  now = Date.now,
}: {
  refreshSession: () => Promise<{ user?: { id?: string | null } } | null | undefined>;
  revalidateProfile: () => Promise<unknown>;
  onSessionEnded: () => void;
  doc?: VisibilityDoc;
  now?: () => number;
}): () => void {
  let lastChecked = now();
  let running = false;

  const check = async () => {
    if (doc.hidden || running) {
      return;
    }
    running = true;
    lastChecked = now();
    try {
      const session = await refreshSession();
      if (!session?.user?.id) {
        onSessionEnded();
        return;
      }
      await revalidateProfile();
    } catch {
      // A network blip is not a logout; the next check tries again.
    } finally {
      running = false;
    }
  };

  const onVisible = () => {
    if (!doc.hidden && now() - lastChecked >= LIVE_SYNC_FOCUS_THROTTLE_MS) {
      void check();
    }
  };

  const poll = setInterval(() => void check(), LIVE_SYNC_POLL_MS);
  doc.addEventListener("visibilitychange", onVisible);

  return () => {
    clearInterval(poll);
    doc.removeEventListener("visibilitychange", onVisible);
  };
}

export function SpaceMarvelLiveSync() {
  const { status, update } = useSession();

  useEffect(() => {
    if (status !== "authenticated") {
      return;
    }
    return startSpaceMarvelLiveSync({
      refreshSession: async () =>
        (await update()) as { user?: { id?: string | null } } | null,
      revalidateProfile: () => mutate("/api/user"),
      onSessionEnded: () => {
        window.location.href = "/login";
      },
    });
  }, [status, update]);

  return null;
}
