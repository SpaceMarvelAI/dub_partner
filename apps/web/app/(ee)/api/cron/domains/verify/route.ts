import { getCustomDomainProvider } from "@/lib/api/domains/provider";
import { isCertificateAtRisk } from "@/lib/api/domains/provider/cloudfront-status";
import { withCron } from "@/lib/cron/with-cron";
import { prisma } from "@/lib/prisma";
import { log } from "@dub/utils";
import { NextResponse } from "next/server";
import { handleDomainUpdates } from "./utils";

/**
 * Cron to check if domains are verified.
 * If a domain is invalid for more than 14 days, we send a reminder email to the workspace owner.
 * If a domain is invalid for more than 28 days, we send a second and final reminder email to the workspace owner.
 * If a domain is invalid for more than 30 days, we delete it from the database.
 **/
// Runs every hour (0 * * * *)

export const dynamic = "force-dynamic";

export const GET = withCron(async () => {
  const domains = await prisma.domain.findMany({
    where: {
      slug: {
        // exclude domains that belong to us
        notIn: [
          "dub.sh",
          "chatg.pt",
          "amzn.id",
          "spti.fi",
          "stey.me",
          "steven.yt",
          "steven.blue",
          "owd.li",
          "elegance.ai",
        ],
      },
      // only check domains that do not belong to a partner program
      partnerProgram: null,
    },
    select: {
      slug: true,
      verified: true,
      primary: true,
      createdAt: true,
    },
    orderBy: {
      lastChecked: "asc",
    },
    take: 30,
  });

  const provider = getCustomDomainProvider();

  const results = await Promise.allSettled(
    domains.map(async (domain) => {
      const { slug, verified, primary, createdAt } = domain;
      // ownership and DNS status are tracked separately (ADR 0001 seam 2);
      // `verified` keeps its old meaning: owned AND correctly configured.
      const status = await provider.getStatus(slug);

      let newVerified: boolean;

      if (!status.exists) {
        newVerified = false;
      } else if (!status.ownershipVerified) {
        const verificationJson = await provider.requestVerification(slug);
        newVerified = !!verificationJson?.verified;
      } else {
        newVerified = !status.dnsMisconfigured;
      }

      // renewal alarm: managed cert failed, or DNS no longer reaches us so
      // CloudFront cannot re-validate it at renewal time
      if (isCertificateAtRisk(status)) {
        await log({
          message: `Domain *${slug}* certificate at risk (cert: ${status.certificate}, dnsMisconfigured: ${status.dnsMisconfigured})`,
          type: "alerts",
        });
      }

      const prismaResponse = await prisma.domain.update({
        where: {
          slug,
        },
        data: {
          verified: newVerified,
          dnsMisconfigured: status.exists ? status.dnsMisconfigured : null,
          certificateStatus: status.certificate,
          lastChecked: new Date(),
        },
      });

      const changed = newVerified !== verified;

      const updates = await handleDomainUpdates({
        domain: slug,
        createdAt,
        verified: newVerified,
        primary,
        changed,
      });

      return {
        domain,
        previousStatus: verified,
        currentStatus: newVerified,
        changed,
        updates,
        prismaResponse,
      };
    }),
  );

  return NextResponse.json(results);
});
