// Customer-facing DNS targets. Defaults are the Vercel-era values; for the
// CloudFront provider set these to the connection-group routing endpoint
// (see docs/runbooks/custom-domains-cloudfront.md). Read process.env directly
// so this stays edge-safe. CloudFront has no apex A record (ADR 0001 s5.2);
// point the A record at an Anycast static IP if you buy one, else ALIAS/ANAME.
export const DUB_CUSTOM_DOMAIN_A_RECORD =
  process.env.NEXT_PUBLIC_CUSTOM_DOMAIN_A_RECORD || "76.76.21.21";
export const DUB_CUSTOM_DOMAIN_CNAME =
  process.env.NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET || "cname.dub.co";
export const DOMAIN_CONNECT_PROVIDER_ID = "dub.co";
export const DOMAIN_CONNECT_KEY_HOST = "_dck1";
export const DEFAULT_DC_SERVICE_APEX = "links-apex";
export const DEFAULT_DC_SERVICE_SUBDOMAIN = "links-subdomain";
export const DEFAULT_DC_SERVICE_EMAIL = "email";
