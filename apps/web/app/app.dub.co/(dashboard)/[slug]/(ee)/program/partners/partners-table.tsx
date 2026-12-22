"use client";

import useGroups from "@/lib/swr/use-groups";
import usePartnersCount from "@/lib/swr/use-partners-count";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { EnrolledPartnerProps } from "@/lib/types";
import { PartnerAvatar } from "@/ui/partners/partner-avatar";
import { AnimatedEmptyState } from "@/ui/shared/animated-empty-state";
import { SearchBoxPersisted } from "@/ui/shared/search-box";
import {
  StatusBadge,
  Table,
  usePagination,
  useRouterStuff,
  useTable,
} from "@dub/ui";
import { Users } from "@dub/ui/icons";
import { cn, currencyFormatter, fetcher } from "@dub/utils";
import { nFormatter } from "@dub/utils/src/functions";
import { ProgramEnrollmentStatus } from "@prisma/client";
import { ColumnDef } from "@tanstack/react-table";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import useSWR from "swr";
import { PartnersFilterBar } from "./partners-filter-bar";
import {
  getPartnerStatusLabel,
  usePartnerFilters,
} from "./use-partner-filters";

// Searching sorts by relevance so the closest match to the query is the first row.
const PARTNER_SEARCH_RESET_PARAMS = ["sortBy", "sortOrder"];

const STATUS_COLORS: Record<ProgramEnrollmentStatus, string> = {
  approved: "bg-green-100 text-green-700",
  pending: "bg-amber-100 text-amber-800",
  invited: "bg-blue-100 text-blue-700",
  declined: "bg-neutral-100 text-neutral-600",
  rejected: "bg-red-100 text-red-700",
  banned: "bg-red-100 text-red-700",
  deactivated: "bg-neutral-100 text-neutral-600",
  archived: "bg-neutral-100 text-neutral-600",
};

export function PartnersTable() {
  const router = useRouter();
  const { searchParams, searchParamsObj, getQueryString } = useRouterStuff();

  const { id: workspaceId, slug: workspaceSlug } = useWorkspace();
  const { program } = useProgram();

  // A blank query is not searchable, and asking for relevance without one is a
  // 400 from the API.
  const search = searchParams.get("search")?.trim();

  const sortBy =
    searchParams.get("sortBy") ||
    (search
      ? "relevance"
      : program?.primaryRewardEvent === "lead"
        ? "totalLeads"
        : "totalSaleAmount");
  const sortOrder = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";

  const { partnersCount, error: countError } = usePartnersCount<number>({});

  const isFiltered = Object.keys(searchParamsObj).some(
    (key) => !["sortBy", "sortOrder", "page"].includes(key),
  );

  const {
    data: partners,
    error,
    isLoading,
    isValidating,
  } = useSWR<EnrolledPartnerProps[]>(
    `/api/partners${getQueryString({ workspaceId, sortBy, sortOrder })}`,
    fetcher,
    {
      keepPreviousData: true,
    },
  );

  const { groups, loading: groupsLoading } = useGroups();

  const {
    filters,
    activeFilters,
    onSelect,
    onRemove,
    onRemoveFilter,
    onRemoveAll,
    setSelectedFilter,
  } = usePartnerFilters({ sortBy, sortOrder });

  const { pagination, setPagination } = usePagination();

  const columns = useMemo<ColumnDef<EnrolledPartnerProps, any>[]>(
    () => [
      {
        id: "partner",
        header: "Partner",
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-3">
            <PartnerAvatar partner={row.original} className="size-9 shrink-0" />
            <div className="min-w-0 leading-5">
              <p className="truncate font-medium text-neutral-900">
                {row.original.name}
              </p>
              <p className="truncate text-neutral-500">{row.original.email}</p>
            </div>
          </div>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => (
          <StatusBadge
            icon={null}
            className={cn(
              "rounded-full px-2.5",
              STATUS_COLORS[row.original.status],
            )}
          >
            {getPartnerStatusLabel(row.original.status)}
          </StatusBadge>
        ),
      },
      {
        id: "group",
        header: "Group",
        cell: ({ row }) =>
          groups?.find((g) => g.id === row.original.groupId)?.name ?? "-",
      },
      {
        id: "totalClicks",
        header: "Clicks",
        cell: ({ row }) => nFormatter(row.original.totalClicks, { full: true }),
      },
      {
        id: "totalSales",
        header: "Sales",
        cell: ({ row }) => nFormatter(row.original.totalSales, { full: true }),
      },
      {
        id: "totalSaleAmount",
        header: "Revenue",
        cell: ({ row }) =>
          currencyFormatter(row.original.totalSaleAmount, {
            trailingZeroDisplay: "stripIfInteger",
          }),
      },
    ],
    [groups],
  );

  const getPartnerUrl = (id: string) =>
    `/${workspaceSlug}/program/partners/${id}`;

  const { table, ...tableProps } = useTable<EnrolledPartnerProps>({
    data: partners || [],
    columns,
    onRowClick: (row, e) => {
      const url = getPartnerUrl(row.original.id);
      if (e.metaKey || e.ctrlKey) window.open(url, "_blank");
      else router.push(url);
    },
    onRowAuxClick: (row) =>
      window.open(getPartnerUrl(row.original.id), "_blank"),
    rowProps: (row) => ({
      onPointerEnter: () => router.prefetch(getPartnerUrl(row.original.id)),
    }),
    pagination,
    onPaginationChange: setPagination,
    getRowId: (row) => row.id,
    thClassName: (columnId) =>
      cn(
        "border-l-0 bg-neutral-50 text-neutral-500 font-normal",
        columnId === "partner" && "w-[30%]",
      ),
    tdClassName: "border-l-0 py-3.5",
    resourceName: (p) => `partner${p ? "s" : ""}`,
    rowCount: partnersCount || 0,
    // rows are memoized, so wait for group names before rendering them
    loading: isLoading || groupsLoading,
    error: error || countError ? "Failed to load partners" : undefined,
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <PartnersFilterBar
          filters={filters}
          activeFilters={activeFilters}
          onSelect={onSelect}
          onRemove={onRemove}
          onRemoveFilter={onRemoveFilter}
          onRemoveAll={onRemoveAll}
          setSelectedFilter={setSelectedFilter}
        />
        <SearchBoxPersisted
          placeholder="Search by name or email"
          inputClassName="h-10 md:w-80"
          loading={isValidating}
          resetParamsOnChange={PARTNER_SEARCH_RESET_PARAMS}
        />
      </div>
      {partners?.length !== 0 ? (
        <Table
          {...tableProps}
          table={table}
          pagination={
            (partnersCount || 0) > pagination.pageSize ? pagination : undefined
          }
          rowCount={partnersCount || 0}
          scrollWrapperClassName="min-h-0"
        />
      ) : (
        <AnimatedEmptyState
          title="No partners found"
          description={
            isFiltered
              ? "No partners found for the selected filters."
              : "No partners have been added to this program yet."
          }
          cardContent={() => (
            <>
              <Users className="size-4 text-neutral-700" />
              <div className="h-2.5 w-24 min-w-0 rounded-sm bg-neutral-200" />
            </>
          )}
        />
      )}
    </div>
  );
}
