"use client";

import { formatApplicationFormData } from "@/lib/partners/format-application-form-data";
import { mutatePrefix } from "@/lib/swr/mutate";
import usePartner from "@/lib/swr/use-partner";
import usePartnersCount from "@/lib/swr/use-partners-count";
import useWorkspace from "@/lib/swr/use-workspace";
import { EnrolledPartnerProps } from "@/lib/types";
import { useApprovePartnerApplicationModal } from "@/ui/modals/approve-partner-application-modal";
import { useRejectPartnerApplicationModal } from "@/ui/modals/reject-partner-application-modal";
import { GroupSelector } from "@/ui/partners/groups/group-selector";
import { PartnerAvatar } from "@/ui/partners/partner-avatar";
import {
  Button,
  LoadingSpinner,
  PaginationControls,
  usePagination,
  useRouterStuff,
} from "@dub/ui";
import { cn, COUNTRIES, fetcher, getPrettyUrl, timeAgo } from "@dub/utils";
import { ProgramApplication } from "@prisma/client";
import Link from "next/link";
import { useState } from "react";
import useSWR from "swr";

const website = (partner: EnrolledPartnerProps) =>
  partner.platforms?.find((p) => p.type === "website")?.identifier;

const country = (partner: EnrolledPartnerProps) =>
  partner.country ? COUNTRIES[partner.country] : null;

const refresh = () => mutatePrefix(["/api/partners", "/api/partners/count"]);

export function ProgramPartnersApplicationsPageClient({
  status,
}: {
  status: "pending" | "rejected";
}) {
  const { id: workspaceId } = useWorkspace();
  const { searchParams, queryParams } = useRouterStuff();
  const { pagination, setPagination } = usePagination();

  const {
    data: partners,
    error,
    isLoading,
  } = useSWR<EnrolledPartnerProps[]>(
    workspaceId &&
      `/api/partners?${new URLSearchParams({
        workspaceId,
        status,
        sortBy: "createdAt",
        sortOrder: "desc",
        includePartnerPlatforms: "true",
        page: String(pagination.pageIndex),
        pageSize: String(pagination.pageSize),
      })}`,
    fetcher,
    { keepPreviousData: true, revalidateOnFocus: false },
  );
  const { partnersCount } = usePartnersCount<number>({
    status,
    ignoreParams: true,
  });

  // ?partnerId= (also used by notification emails), else the newest one
  const partnerId = searchParams.get("partnerId");
  const listed = partnerId
    ? partners?.find((p) => p.id === partnerId)
    : partners?.[0];
  const { partner: fetched } = usePartner({
    partnerId: partnerId && partners && !listed ? partnerId : null,
  });
  const selected = listed ?? (partnerId ? fetched : undefined);

  if (error) {
    return (
      <p className="text-content-subtle py-12 text-sm">
        Failed to load applications
      </p>
    );
  }

  if (isLoading || !partners) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner />
      </div>
    );
  }

  if (!partners.length && !selected) {
    return (
      <p className="py-16 text-center text-sm text-neutral-500">
        No {status} applications
      </p>
    );
  }

  return (
    <div className="@container">
      <div className="@3xl:h-[calc(100dvh-10rem)] @3xl:min-h-[32rem] @3xl:grid-cols-[minmax(0,1fr)_minmax(0,27.5rem)] grid gap-4">
        <div className="border-border-subtle flex min-h-0 flex-col overflow-hidden rounded-2xl border bg-white">
          <div className="min-h-0 grow overflow-y-auto">
            {partners.map((partner) => (
              <button
                key={partner.id}
                type="button"
                aria-pressed={partner.id === selected?.id}
                onClick={() => queryParams({ set: { partnerId: partner.id } })}
                className={cn(
                  "border-border-subtle flex w-full items-center gap-3 border-b px-4 py-3 text-left",
                  partner.id === selected?.id
                    ? "bg-neutral-50"
                    : "hover:bg-neutral-50",
                )}
              >
                <PartnerAvatar partner={partner} className="size-9" />
                <span className="min-w-0 grow">
                  <span className="block truncate text-base text-neutral-900">
                    {partner.name}
                  </span>
                  <span className="block truncate text-sm text-neutral-500">
                    {[
                      website(partner)
                        ? getPrettyUrl(website(partner))
                        : partner.email,
                      country(partner),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-sm text-neutral-500">
                  {timeAgo(partner.createdAt, { withAgo: true })}
                </span>
              </button>
            ))}
          </div>
          {(partnersCount || 0) > pagination.pageSize && (
            <div className="border-border-subtle border-t px-4 py-2">
              <PaginationControls
                pagination={pagination}
                setPagination={setPagination}
                totalCount={partnersCount}
                unit={(p) => `application${p ? "s" : ""}`}
              />
            </div>
          )}
        </div>
        {selected && (
          // keyed so the chosen group resets with the partner
          <ApplicationPanel
            key={selected.id}
            partner={selected}
            onReviewed={async () => {
              queryParams({ del: "partnerId" });
              await refresh();
            }}
          />
        )}
      </div>
    </div>
  );
}

function ApplicationPanel({
  partner,
  onReviewed,
}: {
  partner: EnrolledPartnerProps;
  onReviewed: () => Promise<void>;
}) {
  const { id: workspaceId, slug } = useWorkspace();
  const [groupId, setGroupId] = useState(partner.groupId ?? null);

  const { data: application } = useSWR<ProgramApplication>(
    workspaceId &&
      partner.applicationId &&
      `/api/partners/applications/${partner.applicationId}?workspaceId=${workspaceId}`,
    fetcher,
  );

  const approve = useApprovePartnerApplicationModal({
    partner,
    groupId,
    onConfirm: onReviewed,
  });
  const reject = useRejectPartnerApplicationModal({
    partner,
    onConfirm: onReviewed,
  });

  const site = website(partner);
  const fields = [
    ...(site ? [{ title: "Website", value: site, images: undefined }] : []),
    ...(application ? formatApplicationFormData(application) : []),
  ];

  return (
    <div className="border-border-subtle flex min-h-0 flex-col rounded-2xl border bg-white p-5">
      {approve.ApprovePartnerApplicationModal}
      {reject.RejectPartnerApplicationModal}

      <div className="min-h-0 grow overflow-y-auto">
        <div className="flex items-center gap-3">
          <PartnerAvatar partner={partner} className="size-12" />
          <div className="min-w-0">
            <Link
              href={`/${slug}/program/partners/${partner.id}`}
              className="block truncate text-lg font-semibold text-neutral-900 hover:underline"
            >
              {partner.name}
            </Link>
            <p className="truncate text-sm text-neutral-500">
              {[partner.email, country(partner)].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          {fields.map((field) => (
            <div key={field.title}>
              <p className="text-sm text-neutral-500">{field.title}</p>
              {field.images?.length ? (
                <div className="mt-1 flex flex-wrap gap-2">
                  {field.images.map((url) => (
                    <a key={url} href={url} target="_blank" rel="noreferrer">
                      <img
                        src={url}
                        alt={field.title}
                        className="border-border-subtle size-14 rounded-md border object-cover"
                      />
                    </a>
                  ))}
                </div>
              ) : (
                <p className="mt-0.5 whitespace-pre-wrap break-words text-base text-neutral-900">
                  {field.value || "—"}
                </p>
              )}
            </div>
          ))}
          <div>
            <p className="mb-1 text-sm text-neutral-500">Group</p>
            <GroupSelector
              selectedGroupId={groupId}
              setSelectedGroupId={setGroupId}
            />
          </div>
        </div>
      </div>

      <div className="mt-4 flex gap-2">
        {partner.status === "pending" && (
          <Button
            variant="secondary"
            text="Reject"
            className="h-10 rounded-lg"
            onClick={() => reject.setShowRejectPartnerApplicationModal(true)}
          />
        )}
        {["pending", "rejected"].includes(partner.status) && (
          <Button
            variant="primary"
            text="Approve"
            className="h-10 rounded-lg"
            onClick={() => approve.setShowApprovePartnerApplicationModal(true)}
          />
        )}
      </div>
    </div>
  );
}
