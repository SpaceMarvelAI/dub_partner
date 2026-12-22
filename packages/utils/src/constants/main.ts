import { BRAND_ASSETS_URL, BRAND_DOMAIN, BRAND_SHORT_DOMAIN } from "./brand";

// Self-hosted deployments serve the app, admin console, partner portal and API
// from their own domains instead of Dub's. Each NEXT_PUBLIC_* var below holds a
// full origin (e.g. "https://admin.example.com"); the *_HOSTNAMES sets match on
// bare hostnames, so the scheme is stripped.
//
// Every var is read as a literal `process.env.NEXT_PUBLIC_*` expression and
// never through a computed key: Next.js inlines these at build time by static
// substitution, so a dynamic lookup silently resolves to undefined in the
// browser bundle.
const toHostname = (origin?: string) =>
  origin?.replace(/^https?:\/\//, "").replace(/\/+$/, "") || undefined;

const SELF_HOSTED_HOSTNAMES = {
  app: toHostname(process.env.NEXT_PUBLIC_APP_DOMAIN),
  admin: toHostname(process.env.NEXT_PUBLIC_ADMIN_DOMAIN),
  partners: toHostname(process.env.NEXT_PUBLIC_PARTNERS_DOMAIN),
  api: toHostname(process.env.NEXT_PUBLIC_API_DOMAIN),
};

// drops the unset ones, so an unconfigured deployment keeps Dub's own defaults
const hostnameSet = (...hostnames: (string | undefined)[]) =>
  new Set(hostnames.filter((hostname): hostname is string => !!hostname));

export const SHORT_DOMAIN = BRAND_SHORT_DOMAIN;

export const API_HOSTNAMES = hostnameSet(
  `api.${BRAND_DOMAIN}`,
  `api-staging.${BRAND_DOMAIN}`,
  `api.${SHORT_DOMAIN}`,
  "api.localhost:8888",
  "api.localhost",
  SELF_HOSTED_HOSTNAMES.api,
);

export const API_DOMAIN =
  process.env.NEXT_PUBLIC_VERCEL_ENV === "production"
    ? `https://api.${BRAND_DOMAIN}`
    : process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
      ? `https://api-staging.${BRAND_DOMAIN}`
      : process.env.NEXT_PUBLIC_API_DOMAIN || "http://api.localhost:8888";

export const ADMIN_HOSTNAMES = hostnameSet(
  `admin.${BRAND_DOMAIN}`,
  "admin.localhost:8888",
  "admin.localhost",
  SELF_HOSTED_HOSTNAMES.admin,
);

export const PARTNERS_HOSTNAMES = hostnameSet(
  `partners.${BRAND_DOMAIN}`,
  `partners-staging.${BRAND_DOMAIN}`,
  "partners.localhost:8888",
  "partners.localhost",
  SELF_HOSTED_HOSTNAMES.partners,
);

export const PARTNERS_DOMAIN =
  process.env.NEXT_PUBLIC_VERCEL_ENV === "production"
    ? `https://partners.${BRAND_DOMAIN}`
    : process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
      ? `https://partners-staging.${BRAND_DOMAIN}`
      : process.env.NEXT_PUBLIC_PARTNERS_DOMAIN ||
        "http://partners.localhost:8888";

export const PARTNERS_DOMAIN_WITH_NGROK =
  process.env.NEXT_PUBLIC_VERCEL_ENV === "production"
    ? `https://partners.${BRAND_DOMAIN}`
    : process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
      ? `https://partners-staging.${BRAND_DOMAIN}`
      : process.env.NEXT_PUBLIC_PARTNERS_DOMAIN ||
        process.env.NEXT_PUBLIC_NGROK_URL ||
        "http://partners.localhost:8888";

export const APP_DOMAIN =
  process.env.NEXT_PUBLIC_VERCEL_ENV === "production"
    ? `https://app.${BRAND_DOMAIN}`
    : process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
      ? `https://${process.env.NEXT_PUBLIC_VERCEL_URL || `preview.${BRAND_DOMAIN}`}`
      : process.env.NEXT_PUBLIC_APP_DOMAIN || "http://localhost:8888";

export const APP_DOMAIN_WITH_NGROK =
  process.env.NEXT_PUBLIC_VERCEL_ENV === "production"
    ? `https://app.${BRAND_DOMAIN}`
    : process.env.NEXT_PUBLIC_VERCEL_ENV === "preview"
      ? `https://${process.env.NEXT_PUBLIC_VERCEL_URL || `preview.${BRAND_DOMAIN}`}`
      : process.env.NEXT_PUBLIC_APP_DOMAIN ||
        process.env.NEXT_PUBLIC_NGROK_URL ||
        "http://localhost:8888";

export const isAppHostname = (hostname: string) => {
  if (process.env.NEXT_PUBLIC_VERCEL_ENV === "preview") {
    // pattern of our preview URLs are always "dub-<random-string>.dub.co"
    return hostname.startsWith("dub-") && hostname.endsWith(".dub.co");
  }
  return hostnameSet(
    `app.${BRAND_DOMAIN}`,
    "localhost:8888",
    "localhost",
    SELF_HOSTED_HOSTNAMES.app,
  ).has(hostname);
};

export const DUB_LOGO = `${BRAND_ASSETS_URL}/logo.png`;
export const DUB_LOGO_SQUARE = `${BRAND_ASSETS_URL}/logo-square.png`;
export const DUB_QR_LOGO = `${BRAND_ASSETS_URL}/logo.png`;
export const DUB_WORDMARK = `${BRAND_ASSETS_URL}/wordmark.png`;
export const DUB_THUMBNAIL = `${BRAND_ASSETS_URL}/thumbnail.jpg`;

// Membership of this workspace is what grants admin access, in both
// lib/middleware/admin.ts and lib/auth/admin.ts. The upstream default is
// Dub's own workspace, which does not exist in a self-hosted database — left
// unset, every user falls through to a 404 on the admin console. Set it to
// the workspace id that your staff belong to.
//
// NEXT_PUBLIC_ because client components read it too (e.g. lib/swr/use-domains.ts).
export const DUB_WORKSPACE_ID =
  process.env.NEXT_PUBLIC_ADMIN_WORKSPACE_ID || "cl7pj5kq4006835rbjlt2ofka";
export const ACME_WORKSPACE_ID = "clrei1gld0002vs9mzn93p8ik";
export const ACME_PROGRAM_ID = "prog_CYCu7IMAapjkRpTnr8F1azjN";
export const DEMO_WORKSPACE_ID = "ws_1M0ZVT8Y8C8J2GXFC125KGYCQ";
export const DEMO_PROGRAM_ID = "prog_1M14W60JQ1ZQY65X6694D45W0";
export const LEGAL_WORKSPACE_ID = "clrflia0j0000vs7sqfhz9c7q";
export const LEGAL_USER_ID = "clqei1lgc0000vsnzi01pbf47";

export const R2_URL = process.env.STORAGE_BASE_URL || "https://dubassets.com";

// Network program (TODO: Update this)
export const NETWORK_WORKSPACE_ID = "ws_1KRHGNRSY2YZQZD96H5S85VX6";
export const NETWORK_PROGRAM_ID = "prog_1KRHH2Y9XZJTJDSCD7B5NXECG";
export const NETWORK_PROGRAM_SLUG = "network";
export const NETWORK_PROGRAM_DEFAULT_GROUP_ID = "grp_1KRHH2YV0GH8AN57T1S9W9CBE";
export const NETWORK_PROGRAM_DEFAULT_SALE_REWARD_ID =
  "rw_1KRHH2YVWP5TVHC30CZE5JVK7";
export const NETWORK_USER_ID = "cl7p1s07k000687rbuhpwqkqa";
