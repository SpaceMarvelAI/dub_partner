import {
  applySpaceMarvelLogout,
  verifySpaceMarvelLogoutToken,
} from "@/lib/auth/spacemarvel-sessions";
import { NextRequest, NextResponse } from "next/server";

/**
 * POST /api/spacemarvel/logout
 *
 * OIDC back-channel logout from the SpaceMarvel dashboard (rbac/logout_broadcast.py): the body is
 * {"logout_token": <RS256 JWT>}. Lives under /api/, so dub's middleware never runs and no dub
 * session is needed - the signed token is the authentication. Idempotent: replaying a token ends
 * nothing new.
 */
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { logout_token?: unknown } | null;
  const token = body?.logout_token;

  if (typeof token !== "string" || !token) {
    return NextResponse.json({ error: "logout_token is required" }, { status: 400 });
  }

  let claims: { sub: string; sid?: string };
  try {
    claims = await verifySpaceMarvelLogoutToken(token);
  } catch {
    return NextResponse.json({ error: "Invalid logout token" }, { status: 401 });
  }

  const ended = await applySpaceMarvelLogout(claims);
  return NextResponse.json({ status: "logged_out", sessions: ended });
}
