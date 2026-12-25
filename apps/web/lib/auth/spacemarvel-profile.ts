import { prisma } from "@/lib/prisma";
import { parseSpaceMarvelPlanMap } from "@/lib/spacemarvel/plan";
import { isStored, storage } from "@/lib/storage";
import { Prisma } from "@prisma/client";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { createHash } from "node:crypto";
import {
  getSpaceMarvelDisplayName,
  spaceMarvelOidcSettings,
  type SpaceMarvelProfile,
} from "./spacemarvel-oidc";

/**
 * Server-only helpers for the dashboard profile: pulling it, copying the
 * avatar into our own storage, and applying it to the local Dub user.
 */

const CLOCK_TOLERANCE_SECONDS = 10;
const USERINFO_TIMEOUT_MS = 5_000;

const PROFILE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)+$/;
const PROFILE_SLUG_MAX = 80;

// Kinds the dashboard can broadcast (rbac/profile_broadcast.py). Only
// "profile" maps to anything Dub stores; the rest are accepted and ignored.
const SYNC_KINDS = [
  "profile",
  "onboarding",
  "organisation",
  "subscription_workspace",
  "client_company",
] as const;

export type SpaceMarvelSyncKind = (typeof SYNC_KINDS)[number];

export interface SpaceMarvelSyncClaims {
  sub: string;
  kind: SpaceMarvelSyncKind;
  subscriptionWorkspaceId?: string;
}

type Jwks = Parameters<typeof jwtVerify>[1];

let remoteJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getRemoteJwks() {
  const { issuer } = spaceMarvelOidcSettings;

  if (!issuer) {
    throw new Error("SpaceMarvel OIDC is not configured");
  }

  // Cached across calls by jose (keys + cooldown).
  remoteJwks ??= createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

  return remoteJwks;
}

/**
 * Verify a profile-sync ping from the dashboard: RS256 via the dashboard
 * JWKS, expected issuer, expiry, and the required `sub` / `kind` claims.
 * Mirrors ChatPlatform's verify_profile_sync_token.
 */
export async function verifySpaceMarvelSyncToken(
  token: string,
  jwks: Jwks = getRemoteJwks(),
): Promise<SpaceMarvelSyncClaims> {
  const { payload } = await jwtVerify(token, jwks, {
    issuer: spaceMarvelOidcSettings.issuer,
    algorithms: ["RS256"],
    clockTolerance: CLOCK_TOLERANCE_SECONDS,
  });

  if (typeof payload.exp !== "number") {
    throw new Error("Sync token is missing an exp claim");
  }

  if (typeof payload.sub !== "string" || !payload.sub) {
    throw new Error("Sync token is missing a sub claim");
  }

  const kind = payload.kind;

  if (
    typeof kind !== "string" ||
    !SYNC_KINDS.includes(kind as SpaceMarvelSyncKind)
  ) {
    throw new Error("Sync token has an invalid kind claim");
  }

  const subscriptionWorkspaceId = payload.subscription_workspace_id;

  return {
    sub: payload.sub,
    kind: kind as SpaceMarvelSyncKind,
    ...(typeof subscriptionWorkspaceId === "string" && {
      subscriptionWorkspaceId,
    }),
  };
}

/** Fetch the full profile from the dashboard with a DOT access token. */
export async function fetchSpaceMarvelUserinfo(
  accessToken: string,
): Promise<SpaceMarvelProfile | null> {
  const { issuer } = spaceMarvelOidcSettings;

  if (!issuer) {
    return null;
  }

  try {
    const response = await fetch(`${issuer}/userinfo/`, {
      headers: { authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal: AbortSignal.timeout(USERINFO_TIMEOUT_MS),
    });

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as SpaceMarvelProfile;
  } catch {
    return null;
  }
}

export interface SyncedProfileFields {
  name?: string;
  image?: string | null;
  phone?: string;
  address?: string;
  bio?: string;
  employer?: string;
  profileSlug?: string;
  githubTopLanguages?: string[] | null;
  githubCompany?: string;
  githubLocation?: string;
  theme?: string;
}

/** The dashboard's permanent public profile address, if well formed. */
export function cleanSpaceMarvelProfileSlug(raw: unknown): string | null {
  if (typeof raw !== "string") {
    return null;
  }

  const slug = raw.trim().replace(/^@/, "").toLowerCase();

  return slug.length <= PROFILE_SLUG_MAX && PROFILE_SLUG_RE.test(slug)
    ? slug
    : null;
}

function textClaim(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Apply dashboard userinfo claims to the local Dub user, mirroring
 * ChatPlatform's _apply_dashboard_userinfo:
 *
 * - name: only a usable full_name; an email-shaped one is ignored.
 * - picture / github_top_languages: key presence matters - an explicit null
 *   clears our copy (the dashboard always sends `picture`).
 * - other strings: only overwritten when the dashboard sent a value, so a
 *   partial response can never blank out what we already have.
 * - profile_slug: permanent and dashboard-owned; only a valid value is kept.
 *
 * Never throws: a sync failure must not break login or webhook delivery.
 */
export async function syncSpaceMarvelUserProfile(
  userId: string,
  claims: SpaceMarvelProfile,
): Promise<SyncedProfileFields> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        name: true,
        image: true,
        phone: true,
        address: true,
        bio: true,
        employer: true,
        profileSlug: true,
        githubTopLanguages: true,
        githubCompany: true,
        githubLocation: true,
        theme: true,
      },
    });

    if (!user) {
      return {};
    }

    const applied: SyncedProfileFields = {};

    const name = getSpaceMarvelDisplayName(claims);
    if (name && name !== user.name) {
      applied.name = name;
    }

    if ("picture" in claims) {
      const picture = claims.picture;

      if (typeof picture === "string" && picture) {
        const image = await copyAvatar(userId, picture, user.image);

        if (image && image !== user.image) {
          applied.image = image;
        }
      } else if (user.image !== null) {
        // Explicit null: the dashboard says the person has no photo.
        applied.image = null;
      }
    }

    const phone = textClaim(claims.phone);
    if (phone !== undefined && phone !== user.phone) {
      applied.phone = phone;
    }

    const address = textClaim(claims.address);
    if (address !== undefined && address !== user.address) {
      applied.address = address;
    }

    const bio = textClaim(claims.bio);
    if (bio !== undefined && bio !== user.bio) {
      applied.bio = bio;
    }

    const employer = textClaim(claims.employer);
    if (employer !== undefined && employer !== user.employer) {
      applied.employer = employer;
    }

    const githubCompany = textClaim(claims.github_company);
    if (githubCompany !== undefined && githubCompany !== user.githubCompany) {
      applied.githubCompany = githubCompany;
    }

    const githubLocation = textClaim(claims.github_location);
    if (
      githubLocation !== undefined &&
      githubLocation !== user.githubLocation
    ) {
      applied.githubLocation = githubLocation;
    }

    const theme = textClaim(claims.theme);
    if (theme !== undefined && theme !== user.theme) {
      applied.theme = theme;
    }

    const profileSlug = cleanSpaceMarvelProfileSlug(claims.profile_slug);
    if (profileSlug && profileSlug !== user.profileSlug) {
      applied.profileSlug = profileSlug;
    }

    if ("github_top_languages" in claims) {
      const raw = claims.github_top_languages;
      const languages = Array.isArray(raw)
        ? raw.filter(
            (language): language is string => typeof language === "string",
          )
        : null;

      if (
        JSON.stringify(languages) !== JSON.stringify(user.githubTopLanguages)
      ) {
        applied.githubTopLanguages = languages;
      }
    }

    if (Object.keys(applied).length === 0) {
      return {};
    }

    await prisma.user.update({
      where: { id: userId },
      data: {
        ...applied,
        ...(applied.githubTopLanguages !== undefined && {
          // A nullable Json column needs DbNull for SQL NULL, not plain null.
          githubTopLanguages: applied.githubTopLanguages ?? Prisma.DbNull,
        }),
      } as Prisma.UserUpdateInput,
    });

    return applied;
  } catch (error) {
    console.error(
      "Failed to sync SpaceMarvel profile",
      error instanceof Error ? error.name : "unknown",
    );
    return {};
  }
}

/**
 * Mirror the dashboard's plan claims onto the local User row and (only when
 * SPACEMARVEL_PLAN_MAP is configured) onto the dub workspaces the user owns.
 *
 * Null-aware: a claim that is absent from a partial response never clears a
 * stored value.
 */
export async function syncSpaceMarvelPlanClaims(
  userId: string,
  claims: SpaceMarvelProfile,
  { mapWorkspaces = true }: { mapWorkspaces?: boolean } = {},
): Promise<void> {
  try {
    const data: Prisma.UserUpdateInput = {
      spacemarvelPlanSyncedAt: new Date(),
    };

    const plan = textClaim(claims.plan);
    if (plan) data.spacemarvelPlan = plan;

    const planType = textClaim(claims.plan_type);
    if (planType) data.spacemarvelPlanType = planType;

    const subscriptionWorkspacePlan = textClaim(claims.subscription_workspace_plan);
    if (subscriptionWorkspacePlan) data.spacemarvelSubscriptionWorkspacePlan = subscriptionWorkspacePlan;

    const userPlan = textClaim(claims.user_plan);
    if (userPlan) data.spacemarvelUserPlan = userPlan;

    if (typeof claims.business_plan_lapsed === "boolean") {
      data.spacemarvelPlanLapsed = claims.business_plan_lapsed;
    }

    const subscriptionWorkspaceId = textClaim(claims.subscription_workspace_id);
    if (subscriptionWorkspaceId) {
      data.spacemarvelSubscriptionWorkspaceId = subscriptionWorkspaceId;
    }

    await prisma.user.update({ where: { id: userId }, data });
    if (mapWorkspaces) {
      await syncMappedWorkspacePlan(userId, claims);
    }
  } catch (error) {
    console.error(
      "Failed to sync SpaceMarvel plan",
      error instanceof Error ? error.name : "unknown",
    );
  }
}

/**
 * Apply SPACEMARVEL_PLAN_MAP to the workspaces this user owns. Does nothing
 * (never touches Project.plan) when the env var is unset.
 */
export async function syncMappedWorkspacePlan(
  userId: string,
  claims: SpaceMarvelProfile,
): Promise<void> {
  const planMap = parseSpaceMarvelPlanMap(process.env.SPACEMARVEL_PLAN_MAP);

  if (Object.keys(planMap).length === 0) {
    return;
  }

  // A plan belongs to one subscription workspace (team). Only that team's Owner may carry it onto
  // dub, and only onto dub workspaces linked to that team (unlinked ones they own get linked).
  // Members of a paid team never upgrade their own dub workspaces with it.
  const raw = claims as Record<string, unknown>;
  const subscriptionWorkspaceId = textClaim(raw.subscription_workspace_id);
  const role = textClaim(raw.role)?.toLowerCase();

  if (!subscriptionWorkspaceId || role !== "owner") {
    return;
  }

  const owned = await prisma.projectUsers.findMany({
    where: {
      userId,
      role: "owner",
      project: {
        OR: [
          { spacemarvelSubscriptionWorkspaceId: subscriptionWorkspaceId },
          { spacemarvelSubscriptionWorkspaceId: null },
        ],
      },
    },
    select: { projectId: true },
  });

  if (owned.length === 0) {
    return;
  }

  const dashboardPlan = (
    textClaim(claims.subscription_workspace_plan) ?? textClaim(claims.plan)
  )?.toLowerCase();
  const mappedPlan = dashboardPlan ? planMap[dashboardPlan] : undefined;
  const lapsed =
    typeof claims.business_plan_lapsed === "boolean"
      ? claims.business_plan_lapsed
      : undefined;

  await prisma.project.updateMany({
    where: {
      id: { in: owned.map((row) => row.projectId) },
      OR: [
        { spacemarvelSubscriptionWorkspaceId: subscriptionWorkspaceId },
        { spacemarvelSubscriptionWorkspaceId: null },
      ],
    },
    data: {
      spacemarvelSubscriptionWorkspaceId: subscriptionWorkspaceId,
      ...(mappedPlan && { plan: mappedPlan }),
      ...(lapsed !== undefined && { spacemarvelPlanLapsed: lapsed }),
    },
  });
}

/**
 * The dashboard's picture is usually a presigned S3 URL that expires (1 hour),
 * so hot-linking it would leave broken avatars. Copy it into our bucket and
 * point the user at our permanent copy - same reason as ChatPlatform's
 * avatar_copy. The copy's key carries a tag of the source (host + path, not
 * the changing signature) so the same photo is not downloaded twice.
 */
async function copyAvatar(
  userId: string,
  picture: unknown,
  currentImage: string | null,
): Promise<string | null> {
  const source = avatarSource(picture);

  if (!source) {
    return null;
  }

  // sha1 here is only a short cache tag for a photo URL, not a security use.
  const tag = createHash("sha1").update(source).digest("hex").slice(0, 16);

  if (currentImage && isStored(currentImage) && currentImage.includes(tag)) {
    return null;
  }

  try {
    const { url } = await storage.upload({
      key: `avatars/${userId}/${tag}`,
      body: picture as string,
    });

    return url;
  } catch (error) {
    console.error(
      "Failed to copy SpaceMarvel avatar",
      error instanceof Error ? error.message : "unknown",
    );
    return null;
  }
}

/** Host + path of a fetchable avatar URL, ignoring the rotating signature. */
export function avatarSource(url: unknown): string | null {
  if (typeof url !== "string" || !url) {
    return null;
  }

  try {
    const parsed = new URL(url);

    if (parsed.protocol !== "https:") {
      return null;
    }

    if (parsed.username || parsed.password) {
      return null;
    }

    if (parsed.port && parsed.port !== "443") {
      return null;
    }

    return `${parsed.host}${parsed.pathname}`;
  } catch {
    return null;
  }
}
