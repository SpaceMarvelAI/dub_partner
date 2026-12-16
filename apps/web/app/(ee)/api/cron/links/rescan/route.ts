import { quarantineLink } from "@/lib/api/links/quarantine";
import {
  checkUrlsSafety,
  safeBrowsingEnabled,
} from "@/lib/api/links/safe-browsing";
import { withCron } from "@/lib/cron/with-cron";
import { prisma } from "@/lib/prisma";
import { logAndRespond } from "../../utils";

export const dynamic = "force-dynamic";

// Links per run. Hourly schedule => ~24k links/day.
// ponytail: raise BATCH_SIZE or shorten the interval if the link table outgrows this.
const BATCH_SIZE = 1000;
const RESCAN_AFTER_MS = 24 * 60 * 60 * 1000;

// GET /api/cron/links/rescan (DP-4.2)
// Re-checks existing links' destinations against Safe Browsing (stalest first)
// and quarantines those that went bad after creation.
export const GET = withCron(async () => {
  if (!safeBrowsingEnabled()) {
    return logAndRespond("Safe Browsing not configured. Skipping...");
  }

  const links = await prisma.link.findMany({
    where: {
      quarantinedAt: null,
      disabledAt: null,
      archived: false,
      OR: [
        { lastScannedAt: null },
        { lastScannedAt: { lt: new Date(Date.now() - RESCAN_AFTER_MS) } },
      ],
    },
    orderBy: { lastScannedAt: "asc" }, // MySQL sorts NULL first
    take: BATCH_SIZE,
  });

  if (!links.length) {
    return logAndRespond("No links to rescan.");
  }

  const verdicts = await checkUrlsSafety(links.map((l) => l.url));

  let quarantined = 0;
  const scannedIds: string[] = [];

  for (const link of links) {
    const verdict = verdicts.get(link.url);

    // an unknown verdict (lookup failed, fail-open) still counts as safe here;
    // it is re-checked on the next cycle once lastScannedAt ages out
    if (verdict && !verdict.safe) {
      await quarantineLink(link, verdict.threatTypes);
      quarantined++;
    } else {
      scannedIds.push(link.id);
    }
  }

  await prisma.link.updateMany({
    where: { id: { in: scannedIds } },
    data: { lastScannedAt: new Date() },
  });

  return logAndRespond(
    `Rescanned ${links.length} links, quarantined ${quarantined}.`,
  );
});
