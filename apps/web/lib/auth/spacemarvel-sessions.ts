import { prisma } from "@/lib/prisma";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { spaceMarvelOidcSettings } from "./spacemarvel-oidc";
import {
  clearDashboardJwtCache,
  getSpaceMarvelAccessToken,
  revokeAccountTokens,
  revokeTokenPair,
  type SpaceMarvelTokenFields,
} from "./spacemarvel-tokens";

// Single logout with the SpaceMarvel Dashboard, same model as ChatPlatform's ActiveSession:
// each signed-in device is allow-listed by the Dashboard's device-session id (`sid`).

const BACKCHANNEL_LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

let remoteJwks: JWTVerifyGetKey | undefined;

function getRemoteJwks(): JWTVerifyGetKey {
  const { issuer } = spaceMarvelOidcSettings;
  if (!issuer) {
    throw new Error("SPACEMARVEL_OIDC_ISSUER is not set");
  }
  remoteJwks ??= createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return remoteJwks;
}

const DASHBOARD_LOGOUT_TIMEOUT_MS = 5_000;

/** Allow-list a device at sign-in, together with its own dashboard tokens. */
export async function recordSpaceMarvelSession(
  sid: string,
  userId: string,
  { access_token, refresh_token, expires_at }: SpaceMarvelTokenFields,
) {
  const device = {
    userId,
    createdAt: new Date(),
    access_token: access_token ?? null,
    refresh_token: refresh_token ?? null,
    expires_at: expires_at ?? null,
  };
  await prisma.spaceMarvelSession.upsert({
    where: { sid },
    create: { sid, ...device },
    update: device,
    select: { sid: true },
  });
}

export async function isSpaceMarvelSessionActive(sid: string): Promise<boolean> {
  const row = await prisma.spaceMarvelSession.findUnique({
    where: { sid },
    select: { sid: true },
  });
  return Boolean(row);
}

/** Verify the Dashboard's back-channel `logout_token` (OIDC Back-Channel Logout 1.0). */
export async function verifySpaceMarvelLogoutToken(
  token: string,
  jwks: JWTVerifyGetKey = getRemoteJwks(),
): Promise<{ sub: string; sid?: string }> {
  const { payload } = await jwtVerify(token, jwks, {
    issuer: spaceMarvelOidcSettings.issuer,
    algorithms: ["RS256"],
  });

  const events = payload.events as Record<string, unknown> | undefined;
  if (!events || typeof events !== "object" || !(BACKCHANNEL_LOGOUT_EVENT in events)) {
    throw new Error("Not a back-channel logout token");
  }
  if (typeof payload.sub !== "string" || !payload.sub) {
    throw new Error("Logout token is missing sub");
  }
  // The spec forbids a nonce in a logout token (it would make it a replayable ID token).
  if ("nonce" in payload) {
    throw new Error("Logout token must not contain a nonce");
  }

  return {
    sub: payload.sub,
    sid: typeof payload.sid === "string" && payload.sid ? payload.sid : undefined,
  };
}

/**
 * Apply a Dashboard logout: with a `sid`, end only that device; without one (legacy), end every
 * SpaceMarvel device session of that user. Returns how many dub sessions were ended.
 */
export async function applySpaceMarvelLogout({ sub, sid }: { sub: string; sid?: string }) {
  if (sid) {
    const row = await prisma.spaceMarvelSession.findUnique({ where: { sid }, select: { userId: true } });
    const { count } = await prisma.spaceMarvelSession.deleteMany({ where: { sid } });
    if (row) {
      await clearDashboardJwtCache(row.userId);
    }
    return count;
  }

  const account = await prisma.account.findFirst({
    where: { provider: "spacemarvel", providerAccountId: sub },
    select: { userId: true },
  });
  if (!account) {
    return 0;
  }
  const { count } = await prisma.spaceMarvelSession.deleteMany({
    where: { userId: account.userId },
  });
  await clearDashboardJwtCache(account.userId);
  return count;
}

/**
 * Logging out of dub logs this device out of the Dashboard and, through its broadcast, every other
 * SpaceMarvel app (ChatPlatform's dashboard_logout). Then this device's tokens are revoked; the
 * user's other devices keep theirs. Best-effort: never blocks dub's own logout.
 */
export async function logoutSpaceMarvelDevice({ userId, sid }: { userId: string; sid?: string }) {
  try {
    await logoutAtDashboard(userId, sid);
  } catch (error) {
    logFailure("SpaceMarvel dashboard logout failed", error);
  }

  try {
    if (sid) {
      const device = await prisma.spaceMarvelSession.findUnique({
        where: { sid },
        select: { access_token: true, refresh_token: true },
      });
      await prisma.spaceMarvelSession.deleteMany({ where: { sid } });
      if (device) {
        await revokeTokenPair(device);
      }
    } else {
      await revokeAccountTokens(userId);
    }
  } catch (error) {
    logFailure("SpaceMarvel device logout failed", error);
  }

  await clearDashboardJwtCache(userId);
}

async function logoutAtDashboard(userId: string, sid?: string) {
  const { dashboardBaseUrl } = spaceMarvelOidcSettings;
  if (!dashboardBaseUrl) {
    return;
  }

  const callLogout = (accessToken: string) =>
    fetch(`${dashboardBaseUrl}/api/rbac/auth/workos/logout/`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: sid ? JSON.stringify({ sid }) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(DASHBOARD_LOGOUT_TIMEOUT_MS),
    });

  const accessToken = await getSpaceMarvelAccessToken(userId, { sid });
  if (!accessToken) {
    return;
  }

  let response = await callLogout(accessToken);
  if (response.status === 401) {
    // Refused before its expiry (revoked early): refresh once and retry.
    const refreshed = await getSpaceMarvelAccessToken(userId, { sid, forceRefresh: true });
    if (refreshed) {
      response = await callLogout(refreshed);
    }
  }
  if (!response.ok) {
    throw new Error(`dashboard answered ${response.status}`);
  }
}

function logFailure(message: string, error: unknown) {
  console.error(message, error instanceof Error ? error.message : "unknown");
}
