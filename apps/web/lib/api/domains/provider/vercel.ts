import { addDomainToVercel } from "../add-domain-vercel";
import { getConfigResponse } from "../get-config-response";
import { getDomainResponse } from "../get-domain-response";
import { removeDomainFromVercel } from "../remove-domain-vercel";
import { verifyDomain, verifyDomainWithRetry } from "../verify-domain";
import type { CustomDomainProvider } from "./types";

// Pure delegation to the existing helpers: no behaviour change.
export const vercelProvider: CustomDomainProvider = {
  name: "vercel",
  attach: (domain, opts) => addDomainToVercel(domain, opts),
  detach: (domain) => removeDomainFromVercel(domain),
  getDomainResponse: (domain) => getDomainResponse(domain),
  getConfigResponse: (domain) => getConfigResponse(domain),
  requestVerification: (domain) => verifyDomain(domain),
  requestVerificationWithRetry: (domain, opts) =>
    verifyDomainWithRetry(domain, opts),
  async getStatus(domain) {
    const [domainJson, configJson] = await Promise.all([
      getDomainResponse(domain),
      getConfigResponse(domain),
    ]);
    return {
      exists: domainJson?.error?.code !== "not_found",
      ownershipVerified: !!domainJson?.verified,
      dnsMisconfigured: !!configJson?.misconfigured,
      certificate: "none", // Vercel manages certs; no signal exposed
    };
  },
};
