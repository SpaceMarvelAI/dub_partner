import { prisma } from "@/lib/prisma";
import { sendBatchEmail } from "@dub/email";
import LinkQuarantined from "@dub/email/templates/link-quarantined";
import { Link } from "@prisma/client";
import { linkCache } from "./cache";

// Where owners are told to appeal. Support reinstates via
// POST /api/admin/links/quarantine { domain, key, action: "reinstate" }.
const supportEmail = () =>
  process.env.LINK_SAFETY_SUPPORT_EMAIL || "support@dub.co";

// DP-4.3: flag the link, flip the redirect cache so visitors immediately get
// the interstitial, and email the workspace owners (once - only on transition).
export async function quarantineLink(link: Link, threatTypes: string[]) {
  if (link.quarantinedAt) return;

  const updated = await prisma.link.update({
    where: { id: link.id },
    data: {
      quarantinedAt: new Date(),
      quarantineReason: threatTypes.join(",").slice(0, 255),
    },
  });

  await linkCache.set(updated);

  if (!link.projectId) return;

  const workspace = await prisma.project.findUnique({
    where: { id: link.projectId },
    select: {
      slug: true,
      users: {
        where: { role: "owner", user: { isMachine: false } },
        select: { user: { select: { email: true } } },
      },
    },
  });

  const emails = (workspace?.users ?? [])
    .map((u) => u.user.email)
    .filter((e): e is string => Boolean(e));

  if (!workspace || emails.length === 0) return;

  await sendBatchEmail(
    emails.map((email) => ({
      to: email,
      subject: `Your link ${link.shortLink} has been blocked`,
      replyTo: supportEmail(),
      react: LinkQuarantined({
        email,
        shortLink: link.shortLink,
        url: link.url,
        threatTypes,
        workspaceSlug: workspace.slug,
        supportEmail: supportEmail(),
      }),
      variant: "notifications" as const,
    })),
  );
}

// Support-only. Stamps lastScannedAt so the rescan does not instantly re-flag
// it before the destination is fixed; it will be re-checked on the normal cycle.
export async function reinstateLink(link: Link) {
  const updated = await prisma.link.update({
    where: { id: link.id },
    data: {
      quarantinedAt: null,
      quarantineReason: null,
      lastScannedAt: new Date(),
    },
  });

  await linkCache.set(updated);
  return updated;
}
