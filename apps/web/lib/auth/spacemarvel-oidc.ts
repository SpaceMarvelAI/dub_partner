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
  given_name?: string;
  family_name?: string;
  picture?: string;
  [claim: string]: unknown;
}

const issuer = process.env.SPACEMARVEL_OIDC_ISSUER?.replace(/\/+$/, "");
const clientId = process.env.SPACEMARVEL_OIDC_CLIENT_ID;
const clientSecret = process.env.SPACEMARVEL_OIDC_CLIENT_SECRET;

const wellKnown =
  process.env.SPACEMARVEL_OIDC_WELL_KNOWN?.replace(/\/+$/, "") ||
  (issuer ? `${issuer}/.well-known/openid-configuration` : undefined);

export const SPACEMARVEL_OIDC_SCOPES =
  process.env.SPACEMARVEL_OIDC_SCOPES || "openid profile email";

export const isSpaceMarvelOidcConfigured = Boolean(
  wellKnown && clientId && clientSecret,
);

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

  const name =
    profile.name?.trim() ||
    [profile.given_name, profile.family_name]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ");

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
        id: "spacemarvel",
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
