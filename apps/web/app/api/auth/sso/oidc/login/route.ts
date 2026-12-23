import {
  isSpaceMarvelOidcConfigured,
  sanitizeReturnTo,
} from "@/lib/auth/spacemarvel-oidc";
import { NextRequest, NextResponse } from "next/server";

/**
 * Stable entrypoint for "Sign in with SpaceMarvel".
 *
 *   GET /api/auth/sso/oidc/login?return_to=/links
 *
 * NextAuth v4 only starts an OAuth flow on `POST /api/auth/signin/:provider`
 * with a CSRF token - `GET /api/auth/signin/:provider` just renders or
 * redirects to the sign-in page. So this route performs the same POST the
 * `signIn()` client helper does, server-side, and forwards NextAuth's cookies
 * (state, PKCE, nonce, callback URL) onto a 302 to the dashboard authorize URL.
 * That keeps the entrypoint a single GET with no client-side JavaScript.
 *
 * The legacy dashboard `sso.py` token endpoint is not used.
 */
export async function GET(req: NextRequest) {
  if (!isSpaceMarvelOidcConfigured) {
    return NextResponse.json(
      { error: "SpaceMarvel SSO is not configured." },
      { status: 404 },
    );
  }

  const returnTo = sanitizeReturnTo(req.nextUrl.searchParams.get("return_to"));
  // Behind a TLS-terminating load balancer the public https origin is not reachable from inside the
  // container (the app port speaks plain http), so server-side self-calls use the internal URL.
  // Never derived from the request's Host header. Default: this app on its own port
  // (3000 for `next start`, 8888 for dub's `next dev`).
  const baseUrl =
    process.env.NEXTAUTH_URL_INTERNAL ||
    `http://127.0.0.1:${process.env.PORT || (process.env.NODE_ENV === "production" ? 3000 : 8888)}`;
  const incomingCookie = req.headers.get("cookie") ?? "";
  // so a sign-in started on the admin host comes back to the admin host
  const host = req.headers.get("x-forwarded-host");
  const hostHeader: Record<string, string> = host
    ? { "x-forwarded-host": host }
    : {};

  // 1. Get the CSRF token (and matching cookie) NextAuth requires for sign-in.
  const csrfRes = await fetch(`${baseUrl}/api/auth/csrf`, {
    headers: {
      ...hostHeader,
      ...(incomingCookie && { cookie: incomingCookie }),
    },
    cache: "no-store",
  });

  if (!csrfRes.ok) {
    return NextResponse.json(
      { error: "Could not start SpaceMarvel sign-in." },
      { status: 502 },
    );
  }

  const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };

  // 2. POST to NextAuth exactly like signIn("spacemarvel") does.
  const signInRes = await fetch(`${baseUrl}/api/auth/signin/spacemarvel`, {
    method: "POST",
    headers: {
      ...hostHeader,
      "content-type": "application/x-www-form-urlencoded",
      cookie: mergeCookies(incomingCookie, csrfRes.headers),
    },
    body: new URLSearchParams({
      csrfToken,
      callbackUrl: returnTo,
      json: "true",
    }),
    redirect: "manual",
    cache: "no-store",
  });

  const data = (await signInRes.json().catch(() => null)) as {
    url?: string;
  } | null;
  const redirectUrl = data?.url || signInRes.headers.get("location");

  if (!redirectUrl) {
    return NextResponse.json(
      { error: "Could not start SpaceMarvel sign-in." },
      { status: 502 },
    );
  }

  const response = NextResponse.redirect(redirectUrl);
  for (const cookie of getSetCookies(csrfRes.headers)) {
    response.headers.append("set-cookie", cookie);
  }
  for (const cookie of getSetCookies(signInRes.headers)) {
    response.headers.append("set-cookie", cookie);
  }

  return response;
}

function getSetCookies(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & {
    getSetCookie?: () => string[];
  };

  if (typeof withGetSetCookie.getSetCookie === "function") {
    return withGetSetCookie.getSetCookie();
  }

  const single = headers.get("set-cookie");
  return single ? [single] : [];
}

/** Merge the request's cookie header with any Set-Cookie from a sub-request. */
function mergeCookies(cookieHeader: string, headers: Headers): string {
  const jar = new Map<string, string>();

  for (const part of cookieHeader.split(/; */).filter(Boolean)) {
    const separator = part.indexOf("=");
    if (separator > 0) {
      jar.set(part.slice(0, separator), part.slice(separator + 1));
    }
  }

  for (const setCookie of getSetCookies(headers)) {
    const pair = setCookie.split(";")[0];
    const separator = pair.indexOf("=");
    if (separator > 0) {
      jar.set(pair.slice(0, separator).trim(), pair.slice(separator + 1));
    }
  }

  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}
