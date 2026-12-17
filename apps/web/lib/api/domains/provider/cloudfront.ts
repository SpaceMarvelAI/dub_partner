import {
  CloudFrontClient,
  CreateDistributionTenantCommand,
  DeleteDistributionTenantCommand,
  GetDistributionTenantByDomainCommand,
  GetManagedCertificateDetailsCommand,
  UpdateDistributionTenantCommand,
  VerifyDnsConfigurationCommand,
} from "@aws-sdk/client-cloudfront";
import { sleep } from "@dub/utils";
import { mapCloudFrontStatus } from "./cloudfront-status";
import type { CustomDomainProvider, ProviderResponse } from "./types";

// ponytail: untested against live AWS (no SDK calls could be run when written).
// Multi-tenant distribution tenants live in us-east-1 control plane.

let client: CloudFrontClient | undefined;
const getClient = () =>
  (client ??= new CloudFrontClient({
    region: process.env.CLOUDFRONT_REGION || "us-east-1",
  }));

const tenantName = (domain: string) => domain.toLowerCase().replace(/\./g, "-");

const toError = (e: any): ProviderResponse => {
  const name: string = e?.name ?? "";
  if (/AlreadyExists/i.test(name)) {
    return { error: { code: "domain_already_in_use", message: e.message } };
  }
  if (/NoSuch|NotFound/i.test(name)) {
    return { error: { code: "not_found", message: e.message } };
  }
  return { error: { code: name || "unknown", message: e?.message ?? "error" } };
};

const getTenant = async (domain: string) => {
  try {
    const res = await getClient().send(
      new GetDistributionTenantByDomainCommand({
        Domain: domain.toLowerCase(),
      }),
    );
    return res;
  } catch (e: any) {
    if (/NoSuch|NotFound/i.test(e?.name ?? "")) return null;
    throw e;
  }
};

const getStatus: CustomDomainProvider["getStatus"] = async (domain) => {
  domain = domain.toLowerCase();
  const tenantRes = await getTenant(domain);
  const tenant = tenantRes?.DistributionTenant;
  if (!tenant?.Id) {
    return mapCloudFrontStatus({});
  }
  const [dns, cert] = await Promise.all([
    getClient()
      .send(
        new VerifyDnsConfigurationCommand({ Identifier: tenant.Id, Domain: domain }),
      )
      .catch(() => undefined),
    getClient()
      .send(new GetManagedCertificateDetailsCommand({ Identifier: tenant.Id }))
      .catch(() => undefined),
  ]);
  return mapCloudFrontStatus({
    domainStatus: tenant.Domains?.find((d) => d.Domain === domain)?.Status,
    dnsStatus: dns?.DnsConfigurationList?.find((d) => d.Domain === domain)
      ?.Status,
    certStatus: cert?.ManagedCertificateDetails?.CertificateStatus,
  });
};

export const cloudfrontProvider: CustomDomainProvider = {
  name: "cloudfront",

  async attach(domain) {
    domain = domain.toLowerCase();
    try {
      await getClient().send(
        new CreateDistributionTenantCommand({
          DistributionId: process.env.CLOUDFRONT_MULTI_TENANT_DISTRIBUTION_ID,
          ConnectionGroupId: process.env.CLOUDFRONT_CONNECTION_GROUP_ID,
          Name: tenantName(domain),
          Domains: [{ Domain: domain }],
          Enabled: true,
          ManagedCertificateRequest: {
            // "cloudfront": CloudFront serves the token once DNS points at it.
            // "self-hosted": we serve it, so the cert is issued before DNS cutover.
            ValidationTokenHost:
              process.env.CLOUDFRONT_VALIDATION_TOKEN_HOST === "self-hosted"
                ? "self-hosted"
                : "cloudfront",
          },
        }),
      );
      return { name: domain, verified: false };
    } catch (e) {
      return toError(e);
    }
  },

  async detach(domain) {
    try {
      const res = await getTenant(domain);
      const tenant = res?.DistributionTenant;
      if (!tenant?.Id) return {};
      // a tenant must be disabled before it can be deleted
      let etag = res!.ETag;
      if (tenant.Enabled) {
        const upd = await getClient().send(
          new UpdateDistributionTenantCommand({
            Id: tenant.Id,
            IfMatch: etag,
            DistributionId: tenant.DistributionId,
            Domains: tenant.Domains?.map((d) => ({ Domain: d.Domain })),
            Enabled: false,
          }),
        );
        etag = upd.ETag;
      }
      await getClient().send(
        new DeleteDistributionTenantCommand({ Id: tenant.Id, IfMatch: etag }),
      );
      return {};
    } catch (e) {
      return toError(e);
    }
  },

  getStatus,

  async getDomainResponse(domain) {
    try {
      const s = await getStatus(domain);
      if (!s.exists) {
        return { error: { code: "not_found", message: "Domain not found" } };
      }
      return {
        name: domain,
        apexName: domain,
        verified: s.ownershipVerified,
        verification: [],
      };
    } catch (e) {
      return toError(e);
    }
  },

  async getConfigResponse(domain) {
    try {
      const s = await getStatus(domain);
      return { misconfigured: s.dnsMisconfigured, conflicts: [] };
    } catch (e) {
      return toError(e);
    }
  },

  // No separate "kick" call exists: re-poll tenant status.
  async requestVerification(domain) {
    try {
      const s = await getStatus(domain);
      return { verified: s.ownershipVerified };
    } catch (e) {
      return toError(e);
    }
  },

  async requestVerificationWithRetry(domain, { attempts = 3, delayMs = 2500 } = {}) {
    let last: ProviderResponse = {};
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await sleep(delayMs);
      last = await this.requestVerification(domain);
      if (last.verified) return last;
    }
    return last;
  },
};
