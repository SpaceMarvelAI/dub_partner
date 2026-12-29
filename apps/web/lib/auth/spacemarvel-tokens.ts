import { prisma } from "@/lib/prisma";
import { redis } from "@/lib/upstash/redis";
import {
  SPACEMARVEL_OIDC_PROVIDER_ID,
  spaceMarvelOidcSettings,
} from "./spacemarvel-oidc";

/**
 * Server-only helpers for keeping and using the SpaceMarvel dashboard (DOT)
 * OAuth tokens.
 *
 * Each signed-in device keeps its own tokens on its `SpaceMarvelSession` row, so
 * logging out one device never spends another device's tokens. The `Account` row
 * is only the fallback, for logins without a `sid` and logins made before tokens
 * were stored per device. Tokens are never put in the session JWT or sent to the
 * browser.
 */

const EXPIRY_BUFFER_SECONDS = 5 * 60;
const DEFAULT_EXPIRES_IN_SECONDS = 24 * 60 * 60;
const REQUEST_TIMEOUT_MS = 5_000;
// How many of a user's devices to try when the newest one's tokens turn out to be dead.
const MAX_DEVICES_TRIED = 3;

/**
 * The stored SpaceMarvel dashboard credential can no longer be used (missing,
 * expired beyond refresh, or the JWT exchange was rejected). Callers should ask
 * the user to sign in with SpaceMarvel again instead of falling back to the
 * opaque DOT token.
 */
export class SpaceMarvelReconnectError extends Error {
  constructor(
    message = "SpaceMarvel dashboard session needs to be reconnected",
  ) {
    super(message);
    this.name = "SpaceMarvelReconnectError";
  }
}

export interface SpaceMarvelTokenFields {
  access_token?: string | null;
  refresh_token?: string | null;
  expires_at?: number | null;
  id_token?: string | null;
  scope?: string | null;
  token_type?: string | null;
}

interface StoredTokens {
  store: "device" | "account";
  /** The device's `sid`, or the Account id. */
  id: string;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: number | null;
}

const NO_TOKENS = {
  access_token: null,
  refresh_token: null,
  expires_at: null,
  id_token: null,
};

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
  scope?: string;
  token_type?: string;
  error?: string;
}

/**
 * NextAuth's `linkAccount` copies the first login's tokens to the Account row. Once the device
 * has them, drop that copy: a refresh token is single-use, so two copies would break each other.
 * Tokens of another (older) login stay.
 */
export async function dropAccountTokenCopy(
  providerAccountId: string,
  accessToken: string,
): Promise<void> {
  try {
    await prisma.account.updateMany({
      where: {
        provider: SPACEMARVEL_OIDC_PROVIDER_ID,
        providerAccountId,
        access_token: accessToken,
      },
      data: NO_TOKENS,
    });
  } catch (error) {
    console.error(
      "Failed to drop the copied SpaceMarvel OIDC tokens",
      error instanceof Error ? error.name : "unknown",
    );
  }
}

/**
 * Persist the tokens of a login without a `sid`. `linkAccount` only runs the first
 * time an account is linked, so without this later logins would keep stale
 * tokens forever.
 */
export async function updateSpaceMarvelAccountTokens(
  account: SpaceMarvelTokenFields & { providerAccountId: string },
): Promise<void> {
  const data = {
    ...(account.access_token != null && {
      access_token: account.access_token,
    }),
    ...(account.refresh_token != null && {
      refresh_token: account.refresh_token,
    }),
    ...(account.expires_at != null && { expires_at: account.expires_at }),
    ...(account.id_token != null && { id_token: account.id_token }),
    ...(account.scope != null && { scope: account.scope }),
    ...(account.token_type != null && { token_type: account.token_type }),
  };

  if (Object.keys(data).length === 0) {
    return;
  }

  try {
    await prisma.account.updateMany({
      where: {
        provider: SPACEMARVEL_OIDC_PROVIDER_ID,
        providerAccountId: account.providerAccountId,
      },
      data,
    });
  } catch (error) {
    // Never log the token values themselves.
    console.error(
      "Failed to persist SpaceMarvel OIDC tokens",
      error instanceof Error ? error.name : "unknown",
    );
  }
}

const TOKEN_FIELDS = {
  access_token: true,
  refresh_token: true,
  expires_at: true,
} as const;

/** The user's stored tokens in the order to try them: this device, newest devices, Account. */
async function* storedTokens(
  userId: string,
  sid?: string,
): AsyncGenerator<StoredTokens> {
  const devices = await prisma.spaceMarvelSession.findMany({
    where: {
      userId,
      OR: [{ access_token: { not: null } }, { refresh_token: { not: null } }],
      ...(sid && { sid: { not: sid } }),
    },
    orderBy: { createdAt: "desc" },
    take: MAX_DEVICES_TRIED,
    select: { sid: true, ...TOKEN_FIELDS },
  });

  if (sid) {
    const own = await prisma.spaceMarvelSession.findFirst({
      where: { sid, userId },
      select: { sid: true, ...TOKEN_FIELDS },
    });
    if (own) {
      devices.unshift(own);
    }
  }

  for (const { sid: id, ...tokens } of devices) {
    yield { store: "device", id, ...tokens };
  }

  const account = await prisma.account.findFirst({
    where: { userId, provider: SPACEMARVEL_OIDC_PROVIDER_ID },
    select: { id: true, ...TOKEN_FIELDS },
  });
  if (account) {
    yield { store: "account", ...account };
  }
}

/**
 * Return a valid DOT access token for this user, refreshing it when it is
 * expired or about to expire. Returns null when there is no usable token.
 *
 * With a `sid`, that device's own token comes first. Without one (webhooks, billing), or when
 * that token is dead, any of the user's devices will do: the token only says who the user is.
 */
export async function getSpaceMarvelAccessToken(
  userId: string,
  { forceRefresh = false, sid }: { forceRefresh?: boolean; sid?: string } = {},
): Promise<string | null> {
  for await (const stored of storedTokens(userId, sid)) {
    const { token, dead } = await usableToken(stored, forceRefresh);

    if (token) {
      return token;
    }
    // The dashboard did not answer: trying more devices would only add more timeouts.
    if (!dead) {
      return null;
    }
  }

  return null;
}

interface TokenResult {
  token: string | null;
  /** These tokens can never work again, as opposed to a dashboard that did not answer. */
  dead: boolean;
}

async function usableToken(
  stored: StoredTokens,
  forceRefresh: boolean,
): Promise<TokenResult> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = stored.expires_at ?? 0;

  if (
    !forceRefresh &&
    stored.access_token &&
    expiresAt - EXPIRY_BUFFER_SECONDS > now
  ) {
    return { token: stored.access_token, dead: false };
  }

  const refreshed: TokenResult = stored.refresh_token
    ? await refreshOnce(stored)
    : { token: null, dead: true };

  // A refresh failure is not fatal if the current token has not actually
  // expired yet and the caller did not demand a refresh.
  if (
    !refreshed.token &&
    !forceRefresh &&
    stored.access_token &&
    expiresAt > now
  ) {
    return { token: stored.access_token, dead: false };
  }

  return refreshed;
}

// Refresh tokens rotate with no grace period, so two concurrent refreshes would spend the same
// token and the loser would see invalid_grant. One refresh per stored pair at a time (per process).
const inflightRefreshes = new Map<string, Promise<TokenResult>>();

function refreshOnce(stored: StoredTokens): Promise<TokenResult> {
  const key = `${stored.store}:${stored.id}`;
  const running = inflightRefreshes.get(key);
  if (running) {
    return running;
  }
  const refresh = refreshSpaceMarvelTokens(stored).finally(() => {
    inflightRefreshes.delete(key);
  });
  inflightRefreshes.set(key, refresh);
  return refresh;
}

async function refreshSpaceMarvelTokens(
  stored: StoredTokens,
): Promise<TokenResult> {
  const failed: TokenResult = { token: null, dead: false };
  const { tokenEndpoint, clientId, clientSecret } = spaceMarvelOidcSettings;

  if (!tokenEndpoint || !clientId || !clientSecret || !stored.refresh_token) {
    return failed;
  }

  try {
    const response = await fetch(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: stored.refresh_token,
        client_id: clientId,
        client_secret: clientSecret,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      if (response.status === 400 || response.status === 401) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;

        if (body?.error === "invalid_grant") {
          // Another process may have rotated the token first: use its result.
          const current = await currentTokens(stored);
          if (
            current?.refresh_token &&
            current.refresh_token !== stored.refresh_token
          ) {
            return { token: current.access_token, dead: false };
          }
          // The refresh token is really dead: clear the pair (only if it is still the one we
          // tried) so callers fall back to a fresh login instead of retrying forever.
          await clearSpaceMarvelTokens(stored, stored.refresh_token);
          return { token: null, dead: true };
        }
      }

      return failed;
    }

    const tokens = (await response.json()) as TokenResponse;

    if (!tokens.access_token) {
      return failed;
    }

    const expiresAt =
      Math.floor(Date.now() / 1000) +
      (tokens.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS);

    try {
      await saveRefreshedTokens(stored, {
        access_token: tokens.access_token,
        // Refresh tokens rotate: keep the old one only when the dashboard
        // did not return a replacement.
        refresh_token: tokens.refresh_token ?? stored.refresh_token,
        expires_at: expiresAt,
        ...(tokens.id_token != null && { id_token: tokens.id_token }),
        ...(tokens.scope != null && { scope: tokens.scope }),
        ...(tokens.token_type != null && { token_type: tokens.token_type }),
      });
    } catch (error) {
      console.error(
        "Failed to save refreshed SpaceMarvel OIDC tokens",
        error instanceof Error ? error.name : "unknown",
      );
    }

    return { token: tokens.access_token, dead: false };
  } catch {
    return failed;
  }
}

function currentTokens({ store, id }: StoredTokens) {
  const select = { access_token: true, refresh_token: true } as const;
  return store === "device"
    ? prisma.spaceMarvelSession.findUnique({ where: { sid: id }, select })
    : prisma.account.findUnique({ where: { id }, select });
}

async function saveRefreshedTokens(
  { store, id }: StoredTokens,
  tokens: SpaceMarvelTokenFields,
): Promise<void> {
  if (store === "device") {
    const { access_token, refresh_token, expires_at } = tokens;
    // updateMany: the device may have been logged out meanwhile, which is not an error.
    await prisma.spaceMarvelSession.updateMany({
      where: { sid: id },
      data: { access_token, refresh_token, expires_at },
    });
    return;
  }
  await prisma.account.update({ where: { id }, data: tokens });
}

async function clearSpaceMarvelTokens(
  { store, id }: StoredTokens,
  expectedRefreshToken: string,
): Promise<void> {
  try {
    if (store === "device") {
      await prisma.spaceMarvelSession.updateMany({
        where: { sid: id, refresh_token: expectedRefreshToken },
        data: { access_token: null, refresh_token: null, expires_at: null },
      });
      return;
    }
    await prisma.account.updateMany({
      where: { id, refresh_token: expectedRefreshToken },
      data: NO_TOKENS,
    });
  } catch (error) {
    console.error(
      "Failed to clear SpaceMarvel OIDC tokens",
      error instanceof Error ? error.name : "unknown",
    );
  }
}

/**
 * Exchange the DOT access token for the dashboard's own JWT (what
 * /api/v1 and /api/rbac accept). Mirrors the other SpaceMarvel products'
 * fetch_dashboard_jwt; falls back to the DOT token when the exchange fails.
 */
export async function getDashboardJwt(
  userId: string,
  subscriptionWorkspaceId?: string,
): Promise<string | null> {
  const dotToken = await getSpaceMarvelAccessToken(userId);

  if (!dotToken) {
    return null;
  }

  try {
    return await cachedDashboardJwt(userId, dotToken, subscriptionWorkspaceId);
  } catch {
    return dotToken;
  }
}

/**
 * Strict variant of the exchange: throws SpaceMarvelReconnectError instead of
 * returning the DOT token, for Dashboard APIs that reject the DOT token.
 */
// Dashboard JWTs are cached server-side in Redis (never in the session cookie or the browser),
// per user + subscription workspace, until ~60 s before they expire. Redis trouble only costs a fresh exchange.
const JWT_CACHE_PREFIX = "spacemarvel:dashjwt";
const JWT_CACHE_MARGIN_SECONDS = 60;
// Short cap so a role/subscription workspace change on the Dashboard reaches dub within minutes.
const JWT_CACHE_MAX_SECONDS = 10 * 60;

const jwtCacheKey = (userId: string, subscriptionWorkspaceId?: string) =>
  `${JWT_CACHE_PREFIX}:${userId}:${subscriptionWorkspaceId || "default"}`;
const jwtCacheIndexKey = (userId: string) =>
  `${JWT_CACHE_PREFIX}:${userId}:keys`;

function jwtTtlSeconds(jwt: string): number | null {
  try {
    const payload = JSON.parse(
      Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"),
    ) as {
      exp?: number;
    };
    if (typeof payload.exp !== "number") {
      return null;
    }
    const ttl =
      payload.exp - Math.floor(Date.now() / 1000) - JWT_CACHE_MARGIN_SECONDS;
    return ttl > 0 ? Math.min(ttl, JWT_CACHE_MAX_SECONDS) : null;
  } catch {
    return null;
  }
}

async function cachedDashboardJwt(
  userId: string,
  dotToken: string,
  subscriptionWorkspaceId?: string,
  { fresh = false }: { fresh?: boolean } = {},
): Promise<string> {
  const key = jwtCacheKey(userId, subscriptionWorkspaceId);
  if (!fresh) {
    try {
      const hit = await redis.get<string>(key);
      if (hit) {
        return hit;
      }
    } catch {
      // fall through to a fresh exchange
    }
  }

  const jwt = await exchangeDashboardJwt(dotToken, subscriptionWorkspaceId);
  const ttl = jwtTtlSeconds(jwt);
  if (ttl) {
    try {
      await redis.set(key, jwt, { ex: ttl });
      await redis.sadd(jwtCacheIndexKey(userId), key);
      await redis.expire(jwtCacheIndexKey(userId), JWT_CACHE_MAX_SECONDS);
    } catch {
      // caching is best-effort
    }
  }
  return jwt;
}

/** Drop every cached Dashboard JWT of a user (logout, revoked tokens). Never throws. */
export async function clearDashboardJwtCache(userId: string): Promise<void> {
  try {
    const keys = await redis.smembers(jwtCacheIndexKey(userId));
    await redis.del(jwtCacheIndexKey(userId), ...(keys as string[]));
  } catch {
    // best-effort
  }
}

async function exchangeDashboardJwt(
  dotToken: string,
  subscriptionWorkspaceId?: string,
): Promise<string> {
  const endpoint = spaceMarvelOidcSettings.dashboardBaseUrl
    ? `${spaceMarvelOidcSettings.dashboardBaseUrl}/api/rbac/auth/dashboard-token/`
    : undefined;

  if (!endpoint) {
    throw new SpaceMarvelReconnectError(
      "SpaceMarvel dashboard URL is not configured",
    );
  }

  let response: Response;

  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${dotToken}`,
        "content-type": "application/json",
      },
      body: subscriptionWorkspaceId
        ? JSON.stringify({ subscription_workspace_id: subscriptionWorkspaceId })
        : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new SpaceMarvelReconnectError(
      "Could not reach the SpaceMarvel dashboard",
    );
  }

  if (!response.ok) {
    throw new SpaceMarvelReconnectError(
      `SpaceMarvel dashboard rejected the token exchange (${response.status})`,
    );
  }

  const data = (await response.json().catch(() => null)) as {
    access_token?: string;
  } | null;

  if (!data?.access_token) {
    throw new SpaceMarvelReconnectError(
      "SpaceMarvel dashboard did not return a token",
    );
  }

  return data.access_token;
}

/**
 * Call a Dashboard API with the user's dashboard token, retrying once with a
 * freshly refreshed token after a 401.
 *
 * `path` is either an absolute URL or a path on the dashboard host. If `init`
 * has a body, it must be replayable (string/Buffer, not a stream) for the retry.
 *
 * Options:
 * - `requireJwt`: throw SpaceMarvelReconnectError when the Dashboard JWT
 *   exchange fails instead of falling back to the DOT token.
 * - `subscriptionWorkspaceId`: scope the exchanged Dashboard JWT to this subscription workspace.
 */
export async function dashboardFetch(
  userId: string,
  path: string,
  init?: RequestInit,
  options: { requireJwt?: boolean; subscriptionWorkspaceId?: string } = {},
): Promise<Response> {
  const { requireJwt = false, subscriptionWorkspaceId } = options;
  const dashboardBaseUrl = spaceMarvelOidcSettings.dashboardBaseUrl;
  const url = /^https?:\/\//.test(path)
    ? path
    : `${dashboardBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;

  if (!/^https?:\/\//.test(url)) {
    throw new Error("SpaceMarvel dashboard URL is not configured.");
  }

  const resolveBearer = async (): Promise<string> => {
    if (!requireJwt) {
      const jwt = await getDashboardJwt(userId, subscriptionWorkspaceId);
      if (!jwt) {
        throw new Error(
          "No SpaceMarvel dashboard token available for this user.",
        );
      }
      return jwt;
    }

    const dotToken = await getSpaceMarvelAccessToken(userId);

    if (!dotToken) {
      throw new SpaceMarvelReconnectError(
        "No SpaceMarvel dashboard token available for this user",
      );
    }

    return cachedDashboardJwt(userId, dotToken, subscriptionWorkspaceId, {
      fresh: forceFresh,
    });
  };

  let forceFresh = false;
  let bearer = await resolveBearer();
  let response = await fetch(url, withBearer(init, bearer));

  if (response.status === 401) {
    const refreshedDot = await getSpaceMarvelAccessToken(userId, {
      forceRefresh: true,
    });

    if (refreshedDot) {
      // The cached JWT was refused: drop it, then exchange the (possibly rotated) token again.
      await clearDashboardJwtCache(userId);
      forceFresh = true;
      bearer = await resolveBearer();
      response = await fetch(url, withBearer(init, bearer));
    }
  }

  return response;
}

function withBearer(init: RequestInit | undefined, token: string): RequestInit {
  const headers = new Headers(init?.headers);
  headers.set("authorization", `Bearer ${token}`);

  return { ...init, headers };
}

/**
 * Revoke one pair of dashboard tokens at the IdP. Best-effort: used on sign-out
 * and must never block or fail it.
 */
export async function revokeTokenPair(tokens: {
  access_token: string | null;
  refresh_token: string | null;
}): Promise<void> {
  const { revokeEndpoint, clientId, clientSecret } = spaceMarvelOidcSettings;

  if (!revokeEndpoint || !clientId || !clientSecret) {
    return;
  }

  const revoke = async (
    token: string | null,
    tokenTypeHint: "access_token" | "refresh_token",
  ) => {
    if (!token) {
      return;
    }

    try {
      await fetch(revokeEndpoint, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token,
          token_type_hint: tokenTypeHint,
          client_id: clientId,
          client_secret: clientSecret,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // Best-effort: the token still expires on its own.
    }
  };

  await Promise.all([
    revoke(tokens.access_token, "access_token"),
    revoke(tokens.refresh_token, "refresh_token"),
  ]);
}

/** Revoke and forget the tokens on the user's Account row: sign-out of a login without a `sid`. */
export async function revokeAccountTokens(userId: string): Promise<void> {
  const account = await prisma.account
    .findFirst({
      where: { userId, provider: SPACEMARVEL_OIDC_PROVIDER_ID },
      select: { id: true, access_token: true, refresh_token: true },
    })
    .catch(() => null);

  if (!account) {
    return;
  }

  await revokeTokenPair(account);

  try {
    await prisma.account.update({
      where: { id: account.id },
      data: NO_TOKENS,
    });
  } catch {
    // Best-effort cleanup only.
  }
}
