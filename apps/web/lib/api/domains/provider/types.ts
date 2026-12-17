export type CertificateState = "issued" | "pending" | "failed" | "none";

/**
 * Normalized domain status (ADR 0001 seam 2).
 * `ownershipVerified` and `dnsMisconfigured` are independent: on CloudFront
 * ownership can be valid while DNS points elsewhere, and vice versa.
 * The legacy `Domain.verified` column = ownershipVerified && !dnsMisconfigured.
 */
export interface DomainStatus {
  exists: boolean;
  ownershipVerified: boolean;
  dnsMisconfigured: boolean;
  certificate: CertificateState;
}

export const isDomainVerified = (s: DomainStatus) =>
  s.exists && s.ownershipVerified && !s.dnsMisconfigured;

// Vercel-shaped responses are kept so existing call sites change minimally.
export type ProviderError = { code: string; message: string };
export type ProviderResponse = {
  error?: ProviderError;
  verified?: boolean;
  [key: string]: any;
};

export interface CustomDomainProvider {
  name: "vercel" | "cloudfront";
  attach(
    domain: string,
    opts?: { redirectToApex?: boolean },
  ): Promise<ProviderResponse>;
  detach(domain: string): Promise<ProviderResponse>;
  getStatus(domain: string): Promise<DomainStatus>;
  /** Vercel-shaped: { verified, name, apexName, verification, error } */
  getDomainResponse(domain: string): Promise<ProviderResponse>;
  /** Vercel-shaped: { misconfigured, conflicts, error } */
  getConfigResponse(domain: string): Promise<ProviderResponse>;
  /** Ask the provider to (re)check ownership now. */
  requestVerification(domain: string): Promise<ProviderResponse>;
  requestVerificationWithRetry(
    domain: string,
    opts?: { attempts?: number; delayMs?: number },
  ): Promise<ProviderResponse>;
}
