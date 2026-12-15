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
 * Forwards into NextAuth's OAuth flow for the `spacemarvel` provider. NextAuth
 * sets the state / PKCE cookies, redirects to the dashboard authorize endpoint,
 * and completes the exchange at /api/auth/callback/spacemarvel.
 *
 * This route only builds redirects and validates input, so it stays cheap and
 * runs the same in dev and production.
 */
export function GET(req: NextRequest) {
  if (!isSpaceMarvelOidcConfigured) {
    return NextResponse.json(
      { error: "SpaceMarvel SSO is not configured." },
      { status: 404 },
    );
  }

  const returnTo = sanitizeReturnTo(req.nextUrl.searchParams.get("return_to"));

  const signInUrl = new URL("/api/auth/signin/spacemarvel", req.nextUrl.origin);
  signInUrl.searchParams.set("callbackUrl", returnTo);

  return NextResponse.redirect(signInUrl);
}
