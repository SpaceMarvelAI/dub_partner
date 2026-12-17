import type { CertificateState, DomainStatus } from "./types";

const FAILED_CERT_STATUSES = [
  "failed",
  "validation-timed-out",
  "revoked",
  "expired",
  "inactive",
];

export function mapCertificateState(certStatus?: string): CertificateState {
  if (!certStatus) return "none";
  if (certStatus === "issued") return "issued";
  if (certStatus === "pending-validation") return "pending";
  if (FAILED_CERT_STATUSES.includes(certStatus)) return "failed";
  return "none";
}

/**
 * Pure mapping of CloudFront tenant signals to our status model.
 * - domainStatus: tenant domain association ("active" = ownership verified)
 * - dnsStatus: VerifyDnsConfiguration result for the domain
 * - certStatus: managed certificate status
 * `domainStatus` undefined means the tenant does not exist.
 */
export function mapCloudFrontStatus({
  domainStatus,
  dnsStatus,
  certStatus,
}: {
  domainStatus?: string;
  dnsStatus?: string;
  certStatus?: string;
}): DomainStatus {
  return {
    exists: domainStatus !== undefined,
    ownershipVerified: domainStatus === "active",
    dnsMisconfigured: dnsStatus !== "valid-configuration",
    certificate: mapCertificateState(certStatus),
  };
}

/**
 * ADR 0001 seam 5: a managed cert is renewed by CloudFront only while its
 * validation path (DNS -> CloudFront) works. Flag certs that are failed, or
 * issued but whose DNS no longer points at us (renewal will fail).
 */
export function isCertificateAtRisk(s: DomainStatus): boolean {
  if (!s.exists) return false;
  return (
    s.certificate === "failed" ||
    (s.certificate === "issued" && s.dnsMisconfigured)
  );
}
