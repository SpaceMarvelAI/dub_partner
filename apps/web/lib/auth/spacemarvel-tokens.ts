import { prisma } from "@/lib/prisma";
import {
  SPACEMARVEL_OIDC_PROVIDER_ID,
  spaceMarvelOidcSettings,
} from "./spacemarvel-oidc";

/**
 * Server-only helpers for keeping and using the SpaceMarvel dashboard (DOT)
 * OAuth tokens.
 *
 * Tokens live in the Prisma `Account` row for the `spacemarvel` provider - the
 * same place NextAuth's adapter stores them. They are never put in the session
 * JWT or sent to the browser.
 */

const EXPIRY_BUFFER_SECONDS = 5 * 60;
const DEFAULT_EXPIRES_IN_SECONDS = 24 * 60 * 60;
const REQUEST_TIMEOUT_MS = 5_000;

export interface SpaceMarvelTokenFields {
  access_token?: string | null;
  refresh_token?: string | null;
  expires_at?: number | null;
  id_token?: string | null;
  scope?: string | null;
  token_type?: string | null;
}

interface StoredAccount {
  id: string;
  access_token: string | null;
  refresh_token: string | null;
  expires_at: number | null;
}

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
 * Persist the tokens NextAuth just received. `linkAccount` only runs the first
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

/**
 * Return a valid DOT access token for this user, refreshing it when it is
 * expired or about to expire. Returns null when there is no usable token.
 */
export async function getSpaceMarvelAccessToken(
  userId: string,
  { forceRefresh = false }: { forceRefresh?: boolean } = {},
): Promise<string | null> {
  const account = await prisma.account.findFirst({
    where: {
      userId,
      provider: SPACEMARVEL_OIDC_PROVIDER_ID,
    },
    select: {
      id: true,
      access_token: true,
      refresh_token: true,
      expires_at: true,
    },
  });

  if (!account) {
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  const usableUntil = (account.expires_at ?? 0) - EXPIRY_BUFFER_SECONDS;

  if (!forceRefresh && account.access_token && usableUntil > now) {
    return account.access_token;
  }

  if (account.refresh_token) {
    const refreshed = await refreshOnce(account);

    if (refreshed) {
      return refreshed;
    }
  }

  // A refresh failure is not fatal if the current token has not actually
  // expired yet and the caller did not demand a refresh.
  if (
    !forceRefresh &&
    account.access_token &&
    (account.expires_at ?? 0) > now
  ) {
    return account.access_token;
  }

  return null;
}

// Refresh tokens rotate with no grace period, so two concurrent refreshes would spend the same
// token and the loser would see invalid_grant. One refresh per account at a time (per process).
const inflightRefreshes = new Map<string, Promise<string | null>>();

function refreshOnce(account: StoredAccount): Promise<string | null> {
  const running = inflightRefreshes.get(account.id);
  if (running) {
    return running;
  }
  const refresh = refreshSpaceMarvelTokens(account).finally(() => {
    inflightRefreshes.delete(account.id);
  });
  inflightRefreshes.set(account.id, refresh);
  return refresh;
}

async function refreshSpaceMarvelTokens(
  account: StoredAccount,
): Promise<string | null> {
  const { tokenEndpoint, clientId, clientSecret } = spaceMarvelOidcSettings;

  if (!tokenEndpoint || !clientId || !clientSecret || !account.refresh_token) {
    return null;
  }

  try {
    const response = await fetch(tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: account.refresh_token,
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
          const current = await prisma.account.findUnique({
            where: { id: account.id },
            select: { access_token: true, refresh_token: true },
          });
          if (current?.refresh_token && current.refresh_token !== account.refresh_token) {
            return current.access_token;
          }
          // The refresh token is really dead: clear the pair (only if it is still the one we
          // tried) so callers fall back to a fresh login instead of retrying forever.
          await clearSpaceMarvelTokens(account.id, account.refresh_token);
        }
      }

      return null;
    }

    const tokens = (await response.json()) as TokenResponse;

    if (!tokens.access_token) {
      return null;
    }

    const expiresAt =
      Math.floor(Date.now() / 1000) +
      (tokens.expires_in ?? DEFAULT_EXPIRES_IN_SECONDS);

    try {
      await prisma.account.update({
        where: { id: account.id },
        data: {
          access_token: tokens.access_token,
          // Refresh tokens rotate: keep the old one only when the dashboard
          // did not return a replacement.
          refresh_token: tokens.refresh_token ?? account.refresh_token,
          expires_at: expiresAt,
          ...(tokens.id_token != null && { id_token: tokens.id_token }),
          ...(tokens.scope != null && { scope: tokens.scope }),
          ...(tokens.token_type != null && {
            token_type: tokens.token_type,
          }),
        },
      });
    } catch (error) {
      console.error(
        "Failed to save refreshed SpaceMarvel OIDC tokens",
        error instanceof Error ? error.name : "unknown",
      );
    }

    return tokens.access_token;
  } catch {
    return null;
  }
}

async function clearSpaceMarvelTokens(
  accountId: string,
  expectedRefreshToken: string,
): Promise<void> {
  try {
    await prisma.account.updateMany({
      where: { id: accountId, refresh_token: expectedRefreshToken },
      data: {
        access_token: null,
        refresh_token: null,
        expires_at: null,
        id_token: null,
      },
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
  workspaceId?: string,
): Promise<string | null> {
  const dotToken = await getSpaceMarvelAccessToken(userId);

  if (!dotToken) {
    return null;
  }

  const endpoint = spaceMarvelOidcSettings.dashboardBaseUrl
    ? `${spaceMarvelOidcSettings.dashboardBaseUrl}/api/rbac/auth/dashboard-token/`
    : undefined;

  if (!endpoint) {
    return dotToken;
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${dotToken}`,
        "content-type": "application/json",
      },
      body: workspaceId
        ? JSON.stringify({ workspace_id: workspaceId })
        : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      return dotToken;
    }

    const data = (await response.json()) as { access_token?: string };

    return data.access_token || dotToken;
  } catch {
    return dotToken;
  }
}

/**
 * Call a Dashboard API with the user's dashboard token, retrying once with a
 * freshly refreshed token after a 401.
 *
 * `path` is either an absolute URL or a path on the dashboard host. If `init`
 * has a body, it must be replayable (string/Buffer, not a stream) for the retry.
 */
export async function dashboardFetch(
  userId: string,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  const dashboardBaseUrl = spaceMarvelOidcSettings.dashboardBaseUrl;
  const url = /^https?:\/\//.test(path)
    ? path
    : `${dashboardBaseUrl}${path.startsWith("/") ? path : `/${path}`}`;

  if (!/^https?:\/\//.test(url)) {
    throw new Error("SpaceMarvel dashboard URL is not configured.");
  }

  let bearer = await getDashboardJwt(userId);

  if (!bearer) {
    throw new Error("No SpaceMarvel dashboard token available for this user.");
  }

  let response = await fetch(url, withBearer(init, bearer));

  if (response.status === 401) {
    const refreshedDot = await getSpaceMarvelAccessToken(userId, {
      forceRefresh: true,
    });

    if (refreshedDot) {
      bearer = await getDashboardJwt(userId);

      if (bearer) {
        response = await fetch(url, withBearer(init, bearer));
      }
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
 * Revoke this user's dashboard access + refresh tokens at the IdP. Best-effort:
 * used on sign-out and must never block or fail it.
 */
export async function revokeSpaceMarvelTokens(userId: string): Promise<void> {
  const { revokeEndpoint, clientId, clientSecret } = spaceMarvelOidcSettings;

  if (!revokeEndpoint || !clientId || !clientSecret) {
    return;
  }

  const account = await prisma.account
    .findFirst({
      where: { userId, provider: SPACEMARVEL_OIDC_PROVIDER_ID },
      select: {
        id: true,
        access_token: true,
        refresh_token: true,
      },
    })
    .catch(() => null);

  if (!account) {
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

  await Promise.allSettled([
    revoke(account.access_token, "access_token"),
    revoke(account.refresh_token, "refresh_token"),
  ]);

  try {
    await prisma.account.update({
      where: { id: account.id },
      data: {
        access_token: null,
        refresh_token: null,
        expires_at: null,
        id_token: null,
      },
    });
  } catch {
    // Best-effort cleanup only.
  }
}
