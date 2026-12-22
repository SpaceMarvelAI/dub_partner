// Fork-specific brand config (DP-15 / DP-16.2). Everything is env-driven with
// the upstream Dub values as defaults, so nothing breaks if unset.
// Kept in its own file so upstream merges of main.ts stay trivial.
// NOTE: NEXT_PUBLIC_* must be accessed literally so Next.js can inline them.

export const BRAND_NAME = process.env.NEXT_PUBLIC_BRAND_NAME || "SpaceMarvel";

// marketing / docs site domain (no protocol)
export const BRAND_DOMAIN = process.env.NEXT_PUBLIC_BRAND_DOMAIN || "dub.co";

// default short-link domain
export const BRAND_SHORT_DOMAIN =
  process.env.NEXT_PUBLIC_SHORT_DOMAIN || "dub.sh";

const CONTACT_EMAIL = "hello@spacemarvel.ai";

// marketing / help site origin used in links people click
export const BRAND_SITE_URL =
  process.env.NEXT_PUBLIC_BRAND_SITE_URL || "https://spacemarvel.ai";

export const SUPPORT_EMAIL =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL || CONTACT_EMAIL;

export const BRAND_TWITTER =
  process.env.NEXT_PUBLIC_BRAND_TWITTER || "@dubdotco";

export const BRAND_TAGLINE =
  process.env.NEXT_PUBLIC_BRAND_TAGLINE ||
  "The Modern Link Attribution Platform";

export const BRAND_DESCRIPTION =
  process.env.NEXT_PUBLIC_BRAND_DESCRIPTION ||
  "SpaceMarvel is the modern link attribution platform for short links, conversion tracking, and affiliate programs.";

// Base URL (no trailing slash) for logos/favicons/OG images. Upload the same
// file layout as https://assets.dub.co to your own bucket/CDN and set this.
export const ASSETS_BASE_URL = (
  process.env.NEXT_PUBLIC_ASSETS_URL || "https://assets.dub.co"
).replace(/\/$/, "");

// SpaceMarvel logo files in apps/web/public/_brand (absolute, so emails and
// PDFs can load them)
export const BRAND_ASSETS_URL = (
  process.env.NEXT_PUBLIC_BRAND_ASSETS_URL ||
  `${
    process.env.NEXT_PUBLIC_VERCEL_ENV === "production"
      ? `https://app.${BRAND_DOMAIN}`
      : process.env.NEXT_PUBLIC_APP_DOMAIN || "http://localhost:8888"
  }/_brand`
).replace(/\/$/, "");

// Optional image URLs overriding the built-in SVG logo / favicon (unset = default)
export const BRAND_LOGO_URL = process.env.NEXT_PUBLIC_BRAND_LOGO_URL || "";
export const BRAND_FAVICON_URL =
  process.env.NEXT_PUBLIC_BRAND_FAVICON_URL || "";

// app origin used in emails / unsubscribe links
export const BRAND_APP_URL =
  process.env.NEXT_PUBLIC_BRAND_APP_URL ||
  process.env.NEXT_PUBLIC_APP_DOMAIN ||
  "http://localhost:8888";

// Email senders (full RFC "Name <addr>" strings)
const EMAIL_FROM_NAME = process.env.NEXT_PUBLIC_BRAND_NAME || "SpaceMarvel";
export const EMAIL_FROM_PRIMARY =
  process.env.EMAIL_FROM_PRIMARY || `${EMAIL_FROM_NAME} <${CONTACT_EMAIL}>`;
export const EMAIL_FROM_NOTIFICATIONS =
  process.env.EMAIL_FROM_NOTIFICATIONS ||
  `${EMAIL_FROM_NAME} <${CONTACT_EMAIL}>`;
export const EMAIL_FROM_MARKETING =
  process.env.EMAIL_FROM_MARKETING || `${EMAIL_FROM_NAME} <${CONTACT_EMAIL}>`;

// partner portal origin used in partner-facing emails
export const BRAND_PARTNERS_URL =
  process.env.NEXT_PUBLIC_BRAND_PARTNERS_URL ||
  process.env.NEXT_PUBLIC_PARTNERS_DOMAIN ||
  "http://partners.localhost:8888";
