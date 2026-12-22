"use client";

import { clientAccessCheck } from "@/lib/client-access-check";
import useGroup from "@/lib/swr/use-group";
import usePartner from "@/lib/swr/use-partner";
import useWorkspace from "@/lib/swr/use-workspace";
import { EnrolledPartnerExtendedProps } from "@/lib/types";
import { COMMISSION_ELIGIBLE_ENROLLMENT_STATUSES } from "@/lib/zod/schemas/partners";
import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { Button, useKeyboardShortcut } from "@dub/ui";
import { ChevronRight, Msgs } from "@dub/ui/icons";
import { formatDate, OG_AVATAR_URL } from "@dub/utils";
import Link from "next/link";
import { redirect, useParams, useRouter } from "next/navigation";
import { ReactNode } from "react";
import { useCreateCommissionSheet } from "../../commissions/create-commission-sheet";
import { PartnerNav } from "./partner-nav";
import { PartnerStats } from "./partner-stats";

export default function ProgramPartnerLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { slug: workspaceSlug } = useWorkspace();
  const params = useParams() as { slug: string; partnerId: string };
  const { partner, error: partnerError } = usePartner({
    partnerId: params.partnerId,
  });

  if (partnerError && partnerError.status === 404) {
    redirect(`/${workspaceSlug}/program/partners`);
  }

  return (
    <PageContent
      title={
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={`/${workspaceSlug}/program/partners`}
            className="hover:text-content-emphasis font-normal text-neutral-500 transition-colors"
          >
            Partners
          </Link>
          <ChevronRight className="size-2.5 shrink-0 text-neutral-500 [&_*]:stroke-2" />
          <span className="truncate">{partner?.name}</span>
        </div>
      }
    >
      <PageWidthWrapper className="pb-10 pt-1">
        {partner ? (
          <PartnerHeader partner={partner} />
        ) : (
          <div className="h-14 w-64 animate-pulse rounded-lg bg-neutral-100" />
        )}
        <PartnerNav />
        <div className="mt-5 flex flex-col gap-5">
          <PartnerStats partner={partner} error={Boolean(partnerError)} />
          {children}
        </div>
      </PageWidthWrapper>
    </PageContent>
  );
}

function PartnerHeader({ partner }: { partner: EnrolledPartnerExtendedProps }) {
  const router = useRouter();
  const { slug: workspaceSlug, role } = useWorkspace();
  const { group } = useGroup({
    groupIdOrSlug: partner.groupId ?? undefined,
  });

  const commissionPermissionsError = clientAccessCheck({
    action: "commissions.write",
    role,
    customPermissionDescription: "create commissions",
  }).error;

  const messagesPermissionsError = clientAccessCheck({
    action: "messages.write",
    role,
    customPermissionDescription: "message partners",
  }).error;

  const { createCommissionSheet, setIsOpen: setCreateCommissionSheetOpen } =
    useCreateCommissionSheet({
      nested: true,
    });

  const canCreateCommission = COMMISSION_ELIGIBLE_ENROLLMENT_STATUSES.includes(
    partner.status,
  );

  useKeyboardShortcut(
    "c",
    () => {
      if (canCreateCommission) {
        setCreateCommissionSheetOpen(true);
      }
    },
    { enabled: !commissionPermissionsError },
  );

  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      {createCommissionSheet}
      <div className="flex min-w-0 items-center gap-4">
        <img
          src={partner.image || `${OG_AVATAR_URL}${partner.name}`}
          alt={partner.name}
          className="size-14 shrink-0 rounded-full object-cover"
        />
        <div className="min-w-0">
          <h2 className="text-content-emphasis truncate text-[22px] font-semibold leading-7">
            {partner.name}
          </h2>
          <p className="truncate text-sm text-neutral-500">
            {[
              partner.email,
              `Joined ${formatDate(partner.createdAt, { month: "short" })}`,
              group?.name,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-4">
        <Button
          variant="secondary"
          text="Message"
          icon={<Msgs className="size-4 shrink-0" />}
          onClick={() =>
            router.push(`/${workspaceSlug}/program/messages/${partner.id}`)
          }
          disabledTooltip={messagesPermissionsError || undefined}
          className="h-9 w-fit rounded-lg px-4"
        />
        <Button
          variant="primary"
          text="Create commission"
          onClick={() => setCreateCommissionSheetOpen(true)}
          disabledTooltip={
            commissionPermissionsError ||
            (canCreateCommission
              ? undefined
              : `You can't create a commission for a partner that is ${partner.status}.`)
          }
          className="h-9 w-fit rounded-lg px-4"
        />
      </div>
    </div>
  );
}
