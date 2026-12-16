import type { OAuthConfig } from "next-auth/providers/oauth";

/**
 * SpaceMarvel dashboard OIDC provider.
 *
 * The SpaceMarvel dashboard (spacemarvel_dashboard) is the identity provider for
 * every SpaceMarvel product. Products are OIDC relying parties: the browser is
 * sent to the dashboard's authorize endpoint, the dashboard reuses its own
 * session cookie (shared on `.spacemarvel.ai` in production), and the product
 * receives an authorization code back.
 *
 * This intentionally uses the dashboard's standard OIDC endpoints
 * (django-oauth-toolkit) and NOT the legacy `sso.py` token endpoint.
 *
 * The provider is only registered when the three required env vars are set, so
 * existing deployments keep working untouched.
 */

export interface SpaceMarvelProfile {
  sub?: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  full_name?: string;
  given_name?: string;
  family_name?: string;
  picture?: string | null;
  // Extended dashboard userinfo claims. Typed as unknown because some names
  // collide with standard OIDC claims that have a different shape (address is
  // an object in OIDC, a string in the dashboard), and NextAuth's Profile type
  // must stay assignable to this interface.
  phone?: unknown;
  address?: unknown;
  bio?: unknown;
  employer?: unknown;
  github_company?: unknown;
  github_location?: unknown;
  github_top_languages?: unknown;
  theme?: unknown;
  profile_slug?: unknown;
  // Plan / workspace claims come from the same userinfo response.
  plan?: unknown;
  plan_type?: unknown;
  org_plan?: unknown;
  user_plan?: unknown;
  business_plan_lapsed?: unknown;
  subscription_workspace_id?: unknown;
  workspace_id?: unknown;
  org_id?: unknown;
}

const issuer = process.env.SPACEMARVEL_OIDC_ISSUER?.replace(/\/+$/, "");
const clientId = process.env.SPACEMARVEL_OIDC_CLIENT_ID;
const clientSecret = process.env.SPACEMARVEL_OIDC_CLIENT_SECRET;

const wellKnown =
  process.env.SPACEMARVEL_OIDC_WELL_KNOWN?.replace(/\/+$/, "") ||
  (issuer ? `${issuer}/.well-known/openid-configuration` : undefined);

export const SPACEMARVEL_OIDC_SCOPES =
  process.env.SPACEMARVEL_OIDC_SCOPES || "openid profile email offline_access";

export const SPACEMARVEL_OIDC_PROVIDER_ID = "spacemarvel";

// Shared by the provider below and by server helpers that call the dashboard
// (token refresh, revocation, Dashboard JWT exchange). Never import this into
// client code: clientSecret must stay server-side.
export const spaceMarvelOidcSettings = {
  issuer,
  wellKnown,
  clientId,
  clientSecret,
  scopes: SPACEMARVEL_OIDC_SCOPES,
  tokenEndpoint: issuer ? `${issuer}/token/` : undefined,
  revokeEndpoint: issuer ? `${issuer}/revoke_token/` : undefined,
  // The Dashboard REST API lives next to the OIDC issuer (`<base>/o`).
  dashboardBaseUrl: (
    process.env.SPACEMARVEL_DASHBOARD_URL ||
    issuer?.replace(/\/o$/, "") ||
    ""
  ).replace(/\/+$/, ""),
};

export const isSpaceMarvelOidcConfigured = Boolean(
  wellKnown && clientId && clientSecret,
);

const EMAIL_IN_TEXT = /[^\s@]+@[^\s@]+\.[^\s@]+/;

/** True when the value is, or contains, something shaped like an email address. */
export function looksLikeEmail(value: unknown): boolean {
  return typeof value === "string" && EMAIL_IN_TEXT.test(value);
}

export function getSpaceMarvelDisplayName(profile: SpaceMarvelProfile): string {
  const candidates = [
    profile.full_name,
    profile.name,
    [profile.given_name, profile.family_name].filter(Boolean).join(" "),
  ]
    .map((candidate) => candidate?.trim())
    .filter((candidate): candidate is string => Boolean(candidate));

  // A full_name that is (or contains) an email address is never used as a
  // display name - the dashboard sometimes falls back to the email.
  return candidates.find((candidate) => !looksLikeEmail(candidate)) ?? "";
}

/**
 * Map the dashboard's userinfo / ID token claims to the NextAuth user shape.
 *
 * Email is the identity key: the dashboard has already verified it, and
 * `allowDangerousEmailAccountLinking` lets an existing Dub user with the same
 * email sign in through SpaceMarvel instead of getting "account not linked".
 */
export function mapSpaceMarvelProfile(profile: SpaceMarvelProfile) {
  const email =
    typeof profile.email === "string" ? profile.email.trim() : undefined;

  if (!email) {
    throw new Error(
      "SpaceMarvel OIDC profile is missing an email address. Check that the dashboard client is allowed the `email` scope.",
    );
  }

  const name = getSpaceMarvelDisplayName(profile);

  return {
    id: profile.sub || email,
    name: name || email,
    email,
    image: profile.picture || null,
  };
}

/**
 * Only allow same-origin path destinations after login. Rejects absolute URLs,
 * protocol-relative URLs (`//evil.com`) and backslash tricks (`/\evil.com`),
 * which browsers otherwise treat as cross-origin.
 */
export function sanitizeReturnTo(
  value: string | null | undefined,
  fallback = "/",
): string {
  if (!value) {
    return fallback;
  }

  try {
    // A fixed sentinel origin: any input that resolves to a different origin
    // (absolute URL, protocol-relative URL, backslash variant) is rejected.
    const base = "https://spacemarvel.invalid";
    const url = new URL(value, base);

    if (url.origin !== base) {
      return fallback;
    }

    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

export const spaceMarvelProvider: OAuthConfig<SpaceMarvelProfile> | null =
  isSpaceMarvelOidcConfigured
    ? {
        id: SPACEMARVEL_OIDC_PROVIDER_ID,
        name: "SpaceMarvel",
        type: "oauth",
        wellKnown,
        authorization: {
          params: { scope: SPACEMARVEL_OIDC_SCOPES },
        },
        idToken: true,
        checks: ["pkce", "state", "nonce"],
        clientId,
        clientSecret,
        allowDangerousEmailAccountLinking: true,
        profile: mapSpaceMarvelProfile,
      }
    : null;
