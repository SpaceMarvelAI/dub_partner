"use client";

import { getCsrfToken, useSession } from "next-auth/react";
import { useEffect, useRef } from "react";
import { mutate } from "swr";

export const LIVE_SYNC_POLL_MS = 60_000;
export const LIVE_SYNC_FOCUS_THROTTLE_MS = 30_000;

type VisibilityDoc = Pick<
  Document,
  "hidden" | "addEventListener" | "removeEventListener"
>;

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
  refreshSession: () => Promise<
    { user?: { id?: string | null } } | null | undefined
  >;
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

type SessionUser = {
  id?: string | null;
  name?: string | null;
  email?: string | null;
  image?: string | null;
};
type SessionLike = { user?: SessionUser } | null | undefined;

/**
 * The same request next-auth's `update()` sends (POST /api/auth/session with the CSRF token), so the
 * server still re-reads name/email/image from the DB and runs the single-logout check — but WITHOUT
 * `update()`'s `status: "loading"`, which blanked every session-gated part of the page for a moment
 * on each 60 s check (the "flicker"). Returns null when the session has ended.
 */
export async function fetchSessionSilently({
  fetchImpl = fetch,
  getCsrf = () => getCsrfToken(),
}: {
  fetchImpl?: typeof fetch;
  getCsrf?: () => Promise<string | undefined>;
} = {}): Promise<SessionLike> {
  const csrfToken = await getCsrf();
  const res = await fetchImpl("/api/auth/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ csrfToken }),
  });
  if (!res.ok) {
    throw new Error(`session check failed: ${res.status}`); // a blip, not a logout
  }
  const body = (await res.json()) as SessionLike;
  return body && body.user?.id ? body : null;
}

/** True when what the page shows about the person differs between the two sessions. */
export function sessionUserChanged(
  prev: SessionLike,
  next: SessionLike,
): boolean {
  const a = prev?.user ?? {};
  const b = next?.user ?? {};
  return (["id", "name", "email", "image"] as const).some(
    (k) => (a[k] ?? null) !== (b[k] ?? null),
  );
}

export function SpaceMarvelLiveSync() {
  const { data: session, status, update } = useSession();
  const sessionRef = useRef<SessionLike>(session);
  sessionRef.current = session;

  useEffect(() => {
    if (status !== "authenticated") {
      return;
    }
    return startSpaceMarvelLiveSync({
      refreshSession: async () => {
        const next = await fetchSessionSilently();
        // Only touch the page's session when something the page shows actually changed — that
        // one `update()` is the only moment the page re-renders from this check.
        if (next && sessionUserChanged(sessionRef.current, next)) {
          await update();
        }
        return next;
      },
      revalidateProfile: () => mutate("/api/user"),
      onSessionEnded: () => {
        window.location.href = "/login";
      },
    });
  }, [status, update]);

  return null;
}
