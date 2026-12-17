// Migrate verified custom domains from Vercel to CloudFront SaaS Manager
// (ADR 0001 s8, DP-3.6). Creates one distribution tenant per domain with a
// managed certificate using ValidationTokenHost "self-hosted", so the cert can
// be issued BEFORE the customer's DNS moves. Never touches DNS.
//
//   pnpm -F web script migrate-domains-to-cloudfront                 # dry run (default)
//   pnpm -F web script migrate-domains-to-cloudfront --apply --batch=25
//   ... --only=go.acme.com   (single domain)
//
// Idempotent: domains that already have a tenant are skipped (only their
// validation-token details are re-printed). Calls @aws-sdk/client-cloudfront
// directly; does not use lib/api/domains/provider.
//
// UNVERIFIED: command/field names follow the CloudFront SaaS Manager API as
// documented at the time of writing (CreateDistributionTenant,
// ListDistributionTenants, GetManagedCertificateDetails). If the SDK version in
// use lacks them, bump @aws-sdk/client-cloudfront (run by the user, not here).
import { prisma } from "@/lib/prisma";
import {
  CloudFrontClient,
  CreateDistributionTenantCommand,
  GetManagedCertificateDetailsCommand,
  ListDistributionTenantsCommand,
} from "@aws-sdk/client-cloudfront";
import "dotenv-flow/config";

const apply = process.argv.includes("--apply");
const batchSize = Number(
  process.argv.find((a) => a.startsWith("--batch="))?.split("=")[1] ?? 25,
);
const only = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];

const distributionId = process.env.CLOUDFRONT_MULTI_TENANT_DISTRIBUTION_ID;
const connectionGroupId = process.env.CLOUDFRONT_CONNECTION_GROUP_ID;
if (!distributionId || !connectionGroupId) {
  throw new Error(
    "Set CLOUDFRONT_MULTI_TENANT_DISTRIBUTION_ID and CLOUDFRONT_CONNECTION_GROUP_ID",
  );
}

// CloudFront control plane is global, served from us-east-1.
const cf = new CloudFrontClient({ region: "us-east-1" });

async function existingTenants() {
  const byDomain = new Map<string, string>(); // domain -> tenant id
  let Marker: string | undefined;
  do {
    const res = await cf.send(
      new ListDistributionTenantsCommand({
        Marker,
        AssociationFilter: { DistributionId: distributionId },
      }),
    );
    for (const t of res.DistributionTenantList ?? []) {
      for (const d of t.Domains ?? []) if (d.Domain && t.Id) byDomain.set(d.Domain, t.Id);
    }
    Marker = res.NextMarker;
  } while (Marker);
  return byDomain;
}

async function printToken(domain: string, tenantId: string) {
  const res = await cf.send(
    new GetManagedCertificateDetailsCommand({ Identifier: tenantId }),
  );
  const d = res.ManagedCertificateDetails;
  console.log(
    `  cert=${d?.CertificateStatus} validationTokenHost=${d?.ValidationTokenHost}`,
  );
  // Serve each token at the path/redirect shown, on the customer's domain, from
  // our ALB/app (self-hosted validation). Raw details so nothing is guessed.
  console.log(`  validationTokenDetails: ${JSON.stringify(d?.ValidationTokenDetails ?? [])}`);
}

async function main() {
  console.log(apply ? "APPLY" : "DRY RUN (pass --apply to create tenants)");
  const tenants = await existingTenants();
  const domains = await prisma.domain.findMany({
    where: {
      verified: true,
      ...(only ? { slug: only } : {}),
    },
    select: { slug: true },
    orderBy: { createdAt: "asc" },
  });
  console.log(`${domains.length} verified domains, ${tenants.size} existing tenants`);

  let created = 0;
  for (const { slug } of domains) {
    const existing = tenants.get(slug);
    if (existing) {
      console.log(`SKIP ${slug} (tenant ${existing})`);
      if (apply) await printToken(slug, existing);
      continue;
    }
    if (created >= batchSize) {
      console.log(`Batch of ${batchSize} reached; re-run for the rest.`);
      break;
    }
    console.log(`${apply ? "CREATE" : "WOULD CREATE"} tenant for ${slug}`);
    created++;
    if (!apply) continue;
    try {
      const res = await cf.send(
        new CreateDistributionTenantCommand({
          DistributionId: distributionId,
          Name: slug.replace(/[^a-zA-Z0-9-]/g, "-").slice(0, 128),
          Domains: [{ Domain: slug }],
          ConnectionGroupId: connectionGroupId,
          Enabled: true,
          ManagedCertificateRequest: {
            ValidationTokenHost: "self-hosted",
            PrimaryDomainName: slug,
            CertificateTransparencyLoggingPreference: "enabled",
          },
        }),
      );
      const id = res.DistributionTenant?.Id;
      if (id) await printToken(slug, id);
    } catch (e) {
      // One bad domain must not stop the batch.
      console.error(`  FAILED ${slug}:`, e instanceof Error ? e.message : e);
    }
    await new Promise((r) => setTimeout(r, 500)); // stay under API throttles
  }
  console.log(`Done. ${apply ? "Created" : "Would create"} ${created}.`);
}

main().finally(() => prisma.$disconnect());
