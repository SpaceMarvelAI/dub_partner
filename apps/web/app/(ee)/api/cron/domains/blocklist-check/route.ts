import {
  checkUrlsSafety,
  safeBrowsingEnabled,
} from "@/lib/api/links/safe-browsing";
import { withCron } from "@/lib/cron/with-cron";
import { prisma } from "@/lib/prisma";
import { logAndRespond } from "../../utils";

export const dynamic = "force-dynamic";

// GET /api/cron/domains/blocklist-check (DP-8.1, daily)
// Checks every verified short domain against Google Safe Browsing and alerts
// (DP-8.2) on the transition into / out of the blocklist. Runbook:
// docs/runbooks/blocklisted-domain.md
//
// ponytail: Safe Browsing only. Other blocklists (Spamhaus DBL, SURBL, PhishTank)
// have no free key-less API we can rely on; add them here when one is licensed.
export const GET = withCron(async () => {
  if (!safeBrowsingEnabled()) {
    return logAndRespond("Safe Browsing not configured. Skipping...");
  }

  const domains = await prisma.domain.findMany({
    where: { verified: true, archived: false },
    select: { slug: true, blocklistedAt: true },
  });

  if (!domains.length) {
    return logAndRespond("No domains to check.");
  }

  const urlFor = (slug: string) => `https://${slug}/`;
  const verdicts = await checkUrlsSafety(domains.map((d) => urlFor(d.slug)));
  const now = new Date();

  for (const { slug, blocklistedAt } of domains) {
    const verdict = verdicts.get(urlFor(slug));
    if (!verdict) continue;

    // "LOOKUP_UNAVAILABLE" only appears under SAFE_BROWSING_FAIL_CLOSED; a failed
    // lookup is not evidence of a listing, so leave the state untouched.
    if (verdict.threatTypes.includes("LOOKUP_UNAVAILABLE")) continue;

    const nowListed = !verdict.safe;

    await prisma.domain.update({
      where: { slug },
      data: {
        blocklistCheckedAt: now,
        ...(nowListed !== Boolean(blocklistedAt) && {
          blocklistedAt: nowListed ? now : null,
        }),
      },
    });

    if (nowListed && !blocklistedAt) {
      await alertBlocklisted(slug, verdict.threatTypes);
    } else if (!nowListed && blocklistedAt) {
      console.info(`[blocklist-check] ${slug} is no longer blocklisted.`);
      await postAlert(`:white_check_mark: Short domain ${slug} is clean again.`);
    }
  }

  return logAndRespond(`Checked ${domains.length} domains.`);
});

async function alertBlocklisted(slug: string, threats: string[]) {
  const message = `Short domain ${slug} is BLOCKLISTED by Google Safe Browsing (${threats.join(", ")}). Follow docs/runbooks/blocklisted-domain.md.`;
  console.error(`[blocklist-check] ${message}`);
  await postAlert(`:rotating_light: ${message}`);
}

// DOMAIN_BLOCKLIST_ALERT_WEBHOOK_URL: any Slack-compatible incoming webhook.
// (@dub/utils `log` is unusable here: it only posts when VERCEL_ENV=production.)
async function postAlert(text: string) {
  const hook = process.env.DOMAIN_BLOCKLIST_ALERT_WEBHOOK_URL;
  if (!hook) return;
  try {
    await fetch(hook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
  } catch (error) {
    console.error("[blocklist-check] alert webhook failed", error);
  }
}
