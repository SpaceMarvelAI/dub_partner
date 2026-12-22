import { cloudfrontProvider } from "./cloudfront";
import type { CustomDomainProvider } from "./types";
import { vercelProvider } from "./vercel";

export * from "./types";

/**
 * CUSTOM_DOMAIN_PROVIDER=vercel|cloudfront (default vercel).
 *
 * NOTE (ADR 0001 seam 4): the nameserver-delegation path
 * (configure-vercel-nameservers.ts, claim-dot-link-domain.ts,
 * finalize-premium-domain-registration.ts) deliberately stays on Vercel
 * and does not go through this provider.
 */
export const getCustomDomainProvider = (): CustomDomainProvider =>
  process.env.CUSTOM_DOMAIN_PROVIDER === "cloudfront"
    ? cloudfrontProvider
    : vercelProvider;
