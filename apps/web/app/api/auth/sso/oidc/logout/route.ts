import { spaceMarvelOidcSettings } from "@/lib/auth/spacemarvel-oidc";
import { NextResponse } from "next/server";

/**
 * Last step of "Log out" for SpaceMarvel sign-ins.
 *
 *   signOut({ callbackUrl: "/api/auth/sso/oidc/logout" })  ->  GET here
 *
 * NextAuth's signOut ends the dub session, and its signOut event already logs this device out of
 * the dashboard API (logoutSpaceMarvelDevice). The browser still holds the dashboard's own login
 * cookie, though, so the next visit to /login would sign straight back in. This route sends the
 * browser to the dashboard's RP-initiated logout (/o/logout/, no confirmation prompt), which
 * clears that cookie and returns to dub's /login: the SpaceMarvel login screen.
 *
 * The return address must be listed in post_logout_redirect_uris on dub's OAuth application in
 * the dashboard. Without SpaceMarvel SSO configured it falls back to dub's own /login.
 */
export function GET() {
  const appUrl = (process.env.NEXTAUTH_URL || "").replace(/\/+$/, "");
  const { issuer, clientId } = spaceMarvelOidcSettings;

  if (!issuer || !clientId || !appUrl) {
    return NextResponse.redirect(
      new URL("/login", appUrl || "http://localhost:3000"),
    );
  }

  const logoutUrl = new URL(`${issuer.replace(/\/+$/, "")}/logout/`);
  logoutUrl.searchParams.set("client_id", clientId);
  logoutUrl.searchParams.set("post_logout_redirect_uri", `${appUrl}/login`);

  return NextResponse.redirect(logoutUrl);
}
