import {
  fetchSpaceMarvelUserinfo,
  syncSpaceMarvelUserProfile,
  verifySpaceMarvelSyncToken,
} from "@/lib/auth/spacemarvel-profile";
import { getSpaceMarvelAccessToken } from "@/lib/auth/spacemarvel-tokens";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";

/**
 * POST /api/spacemarvel/profile-sync
 *
 * The SpaceMarvel dashboard POSTs {"sync_token": <RS256 JWT>} when a user's
 * profile changes (rbac/profile_broadcast.py). The ping carries no profile
 * data: we verify it, then pull the fresh profile from the dashboard with the
 * user's stored DOT token.
 *
 * Lives under /api/, so dub's middleware never runs for it and no dub session
 * is required - the signed token is the authentication.
 */
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as {
    sync_token?: unknown;
  } | null;

  const syncToken =
    typeof body?.sync_token === "string" ? body.sync_token : null;

  if (!syncToken) {
    return NextResponse.json({ error: "Missing sync_token" }, { status: 400 });
  }

  let claims;

  try {
    claims = await verifySpaceMarvelSyncToken(syncToken);
  } catch {
    return NextResponse.json({ error: "Invalid sync token" }, { status: 401 });
  }

  // Dub only mirrors the user's own profile fields today.
  if (claims.kind !== "profile") {
    return NextResponse.json({ status: "ignored" });
  }

  const account = await prisma.account.findFirst({
    where: {
      provider: "spacemarvel",
      providerAccountId: claims.sub,
    },
    select: { userId: true },
  });

  if (!account) {
    return NextResponse.json({ status: "ignored" });
  }

  const accessToken = await getSpaceMarvelAccessToken(account.userId);

  if (!accessToken) {
    return NextResponse.json({ status: "ignored" });
  }

  const userinfo = await fetchSpaceMarvelUserinfo(accessToken);

  if (!userinfo) {
    return NextResponse.json({ status: "error" });
  }

  const synced = await syncSpaceMarvelUserProfile(account.userId, userinfo);

  return NextResponse.json({
    status: "synced",
    fields: Object.keys(synced),
  });
}
