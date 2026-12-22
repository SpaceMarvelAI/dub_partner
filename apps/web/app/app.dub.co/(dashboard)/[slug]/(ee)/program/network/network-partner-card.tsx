"use client";

import { updateDiscoveredPartnerAction } from "@/lib/actions/partners/update-discovered-partner";
import { mutatePrefix } from "@/lib/swr/mutate";
import usePartnerNetworkInvitesUsage from "@/lib/swr/use-partner-network-invites-usage";
import useWorkspace from "@/lib/swr/use-workspace";
import { NetworkPartnerProps } from "@/lib/types";
import { useTrialLimitActivateModal } from "@/ui/modals/trial-limit-activate-modal";
import { PartnerAvatar } from "@/ui/partners/partner-avatar";
import { Button, useRouterStuff } from "@dub/ui";
import {
  COUNTRIES,
  isClickOnInteractiveChild,
  isWorkspaceBillingTrialActive,
  nFormatter,
  timeAgo,
} from "@dub/utils";
import { EmailContent } from "app/app.dub.co/(dashboard)/[slug]/(ee)/program/partners/invite-email-preview";
import { InviteNetworkPartnerSheet } from "app/app.dub.co/(dashboard)/[slug]/(ee)/program/partners/invite-network-partner-sheet";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

export function NetworkPartnerCard({
  partner,
}: {
  partner?: NetworkPartnerProps;
}) {
  const { slug: workspaceSlug } = useWorkspace();
  const { queryParams } = useRouterStuff();

  if (!partner) {
    return (
      <div className="border-border-subtle h-[214px] animate-pulse rounded-2xl border bg-neutral-50" />
    );
  }

  const enrolled = partner.invitedAt || partner.recruitedAt;

  const tags = [
    ...(partner.salesChannels ?? []),
    ...(partner.categories ?? []),
  ].slice(0, 2);

  const audience = partner.platforms.reduce(
    (sum, p) => sum + (p.verifiedAt ? Number(p.subscribers ?? 0) : 0),
    0,
  );

  return (
    <div
      className="border-border-subtle hover:drop-shadow-card-hover cursor-pointer rounded-2xl border bg-white p-5 transition-[filter]"
      onClick={(e) => {
        if (isClickOnInteractiveChild(e)) return;
        if (enrolled) {
          window.open(
            `/${workspaceSlug}/program/partners/${partner.id}`,
            "_blank",
          );
        } else {
          queryParams({ set: { partnerId: partner.id } });
        }
      }}
    >
      <div className="flex items-center gap-3">
        <PartnerAvatar partner={partner} className="size-11" />
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-neutral-900">
            {partner.name}
          </p>
          <p className="truncate text-sm text-neutral-500">
            {partner.country ? COUNTRIES[partner.country] : "Planet Earth"}
          </p>
        </div>
      </div>

      <div className="mt-4 flex h-6 gap-2 overflow-hidden">
        {tags.map((tag) => (
          <span
            key={tag}
            className="whitespace-nowrap rounded-full bg-neutral-100 px-2 py-0.5 text-sm text-neutral-700"
          >
            {tag.replace(/_/g, " ")}
          </span>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        {[
          ["Audience", audience ? nFormatter(audience).toLowerCase() : "—"],
          [
            "Conversion",
            partner.conversionRate != null
              ? `${(partner.conversionRate * 100).toFixed(1)}%`
              : "—",
          ],
        ].map(([label, value]) => (
          <div key={label}>
            <p className="text-sm text-neutral-500">{label}</p>
            <p className="text-base font-semibold text-neutral-900">{value}</p>
          </div>
        ))}
      </div>

      <div className="mt-3">
        {enrolled ? (
          <p className="flex h-9 items-center justify-center text-sm text-neutral-500">
            {partner.recruitedAt
              ? `Recruited ${timeAgo(partner.recruitedAt, { withAgo: true })}`
              : `Invited ${timeAgo(partner.invitedAt, { withAgo: true })}`}
          </p>
        ) : (
          <CardActions partner={partner} />
        )}
      </div>
    </div>
  );
}

function CardActions({ partner }: { partner: NetworkPartnerProps }) {
  const { id: workspaceId } = useWorkspace();
  const { trialEndsAt } = useWorkspace();
  const { openTrialLimitModal, TrialLimitActivateModal } =
    useTrialLimitActivateModal();
  const trialActive = isWorkspaceBillingTrialActive(trialEndsAt);

  const [showInviteSheet, setShowInviteSheet] = useState(false);
  const [inviteEmailContent, setInviteEmailContent] =
    useState<EmailContent | null>(null);

  const { remaining: remainingInvites } = usePartnerNetworkInvitesUsage();
  const atNetworkInviteLimit = remainingInvites === 0;
  const disabled = atNetworkInviteLimit && !trialActive;

  const handleInvitePress = () => {
    if (trialActive && atNetworkInviteLimit) {
      openTrialLimitModal("networkInvites");
      return;
    }
    setShowInviteSheet(true);
  };

  const ignored = Boolean(partner.ignoredAt);
  const { executeAsync: updatePartner, isPending } = useAction(
    updateDiscoveredPartnerAction,
  );

  const toggleIgnored = async () => {
    const result = await updatePartner({
      workspaceId: workspaceId!,
      partnerId: partner.id,
      ignored: !ignored,
    });
    if (!result?.data) {
      toast.error("Failed to update partner");
      return;
    }
    await mutatePrefix("/api/network/partners");
  };

  return (
    // clicks in here (and in the invite sheet) must not open the card
    <div onClick={(e) => e.stopPropagation()}>
      <TrialLimitActivateModal />
      <InviteNetworkPartnerSheet
        nested
        isOpen={showInviteSheet}
        setIsOpen={setShowInviteSheet}
        partner={partner}
        emailContent={inviteEmailContent}
        onEmailContentChange={setInviteEmailContent}
        onSuccess={() => {
          mutatePrefix("/api/network/partners");
        }}
        {...(trialActive && {
          onInviteLimitError: () => openTrialLimitModal("networkInvites"),
        })}
      />
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="secondary"
          text={ignored ? "Unignore" : "Ignore"}
          loading={isPending}
          onClick={toggleIgnored}
          className="h-9 rounded-lg"
        />
        <Button
          type="button"
          variant="primary"
          text="Invite"
          disabled={disabled}
          onClick={handleInvitePress}
          className="h-9 rounded-lg"
        />
      </div>
    </div>
  );
}
