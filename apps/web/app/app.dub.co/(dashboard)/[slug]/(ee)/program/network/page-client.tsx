"use client";

import useNetworkPartnersCount from "@/lib/swr/use-network-partners-count";
import useWorkspace from "@/lib/swr/use-workspace";
import { NetworkPartnerProps } from "@/lib/types";
import { PARTNER_NETWORK_MAX_PAGE_SIZE } from "@/lib/zod/schemas/partner-network";
import { NetworkPartnerSheet } from "@/ui/partners/partner-network/network-partner-sheet";
import { PaginationControls, usePagination, useRouterStuff } from "@dub/ui";
import { cn, fetcher } from "@dub/utils";
import { useEffect, useMemo, useState } from "react";
import useSWR from "swr";
import { NetworkEmptyState } from "./network-empty-state";
import { NetworkPartnerCard } from "./network-partner-card";
import { NETWORK_TABS } from "./network-tabs";

const SEGMENTS = [
  { value: null, label: "All" },
  { value: "saas", label: "SaaS reviewers" },
  { value: "newsletters", label: "Newsletters" },
  { value: "youtube", label: "YouTube" },
  { value: "agencies", label: "Agencies" },
];

export function ProgramPartnerNetworkPageClient() {
  const { id: workspaceId } = useWorkspace();
  const { searchParams, getQueryString, queryParams } = useRouterStuff();

  const status =
    NETWORK_TABS.find(({ value }) => value === searchParams.get("tab"))
      ?.value || "discover";
  const segment = searchParams.get("segment");

  const { data: partnerCounts, error: countError } = useNetworkPartnersCount();

  const {
    data: partners,
    error,
    isValidating,
  } = useSWR<NetworkPartnerProps[]>(
    workspaceId &&
      `/api/network/partners${getQueryString(
        { workspaceId, status },
        { exclude: ["tab", "partnerId"] },
      )}`,
    fetcher,
    { revalidateOnFocus: false, keepPreviousData: true },
  );

  const { pagination, setPagination } = usePagination(
    PARTNER_NETWORK_MAX_PAGE_SIZE,
  );
  const totalCount =
    partnerCounts?.[status as "discover" | "invited" | "ignored"] ?? 0;

  const [detailsSheetState, setDetailsSheetState] = useState<
    | { open: false; partnerId: string | null }
    | { open: true; partnerId: string }
  >({ open: false, partnerId: null });

  useEffect(() => {
    const partnerId = searchParams.get("partnerId");
    if (partnerId) setDetailsSheetState({ open: true, partnerId });
  }, [searchParams]);

  const { currentPartner } = useCurrentPartner({
    partners,
    partnerId: detailsSheetState.partnerId,
    partnerListStatus: status,
  });

  const [previousPartnerId, nextPartnerId] = useMemo(() => {
    if (!partners || !detailsSheetState.partnerId) return [null, null];

    const currentIndex = partners.findIndex(
      ({ id }) => id === detailsSheetState.partnerId,
    );
    if (currentIndex === -1) return [null, null];

    return [
      currentIndex > 0 ? partners[currentIndex - 1].id : null,
      currentIndex < partners.length - 1 ? partners[currentIndex + 1].id : null,
    ];
  }, [partners, detailsSheetState.partnerId]);

  return (
    <div className="flex flex-col">
      {detailsSheetState.partnerId && currentPartner && (
        <NetworkPartnerSheet
          isOpen={detailsSheetState.open}
          setIsOpen={(open) =>
            setDetailsSheetState((s) => ({ ...s, open }) as any)
          }
          partner={currentPartner}
          onPrevious={
            previousPartnerId
              ? () =>
                  queryParams({
                    set: { partnerId: previousPartnerId },
                  })
              : undefined
          }
          onNext={
            nextPartnerId
              ? () =>
                  queryParams({
                    set: { partnerId: nextPartnerId },
                  })
              : undefined
          }
        />
      )}

      <div className="mb-4 flex flex-wrap gap-2">
        {SEGMENTS.map(({ value, label }) => (
          <button
            key={label}
            type="button"
            aria-pressed={segment === value}
            onClick={() =>
              queryParams(
                value
                  ? { set: { segment: value }, del: "page" }
                  : { del: ["segment", "page"] },
              )
            }
            className={cn(
              "h-9 rounded-full border px-3.5 text-sm transition-colors",
              segment === value
                ? "border-neutral-900 bg-neutral-900 text-white"
                : "border-neutral-200 bg-white text-neutral-900 hover:bg-neutral-50",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {error || countError ? (
        <div className="text-content-subtle py-12 text-sm">
          Failed to load partners
        </div>
      ) : !partners || partners.length ? (
        <>
          <div
            className={cn(
              "@3xl/page:grid-cols-3 @xl/page:grid-cols-2 grid grid-cols-1 gap-4 transition-opacity",
              isValidating && "opacity-50",
            )}
          >
            {partners
              ? partners.map((partner) => (
                  <NetworkPartnerCard key={partner.id} partner={partner} />
                ))
              : [...Array(6)].map((_, idx) => <NetworkPartnerCard key={idx} />)}
          </div>
          {totalCount > PARTNER_NETWORK_MAX_PAGE_SIZE && (
            <div className="mt-4">
              <PaginationControls
                pagination={pagination}
                setPagination={setPagination}
                totalCount={totalCount}
                unit={(p) => `partner${p ? "s" : ""}`}
              />
            </div>
          )}
        </>
      ) : (
        <NetworkEmptyState
          isFiltered={Boolean(segment)}
          isStarred={false}
          onClearAllFilters={() => queryParams({ del: ["segment", "page"] })}
        />
      )}
    </div>
  );
}

/** Gets the current partner from the loaded partners array if available, or a separate fetch if not */
function useCurrentPartner({
  partners,
  partnerId,
  partnerListStatus,
}: {
  partners?: NetworkPartnerProps[];
  partnerId: string | null;
  partnerListStatus: string;
}) {
  const { id: workspaceId } = useWorkspace();

  let currentPartner = partnerId
    ? partners?.find(({ id }) => id === partnerId)
    : null;

  const fetchPartnerId =
    partners && partnerId && !currentPartner ? partnerId : null;

  const { data: fetchedPartners, isLoading } = useSWR<NetworkPartnerProps>(
    fetchPartnerId &&
      `/api/network/partners?workspaceId=${workspaceId}&partnerIds=${fetchPartnerId}&status=${partnerListStatus}`,
    fetcher,
    {
      keepPreviousData: true,
    },
  );

  if (!currentPartner && fetchedPartners?.[0]?.id === partnerId)
    currentPartner = fetchedPartners[0];

  return { currentPartner, isLoading };
}
