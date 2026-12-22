"use client";

import useGroupsCount from "@/lib/swr/use-groups-count";
import useWorkspace from "@/lib/swr/use-workspace";
import { GroupExtendedProps } from "@/lib/types";
import { GroupColorCircle } from "@/ui/partners/groups/group-color-circle";
import { Table, usePagination, useRouterStuff, useTable } from "@dub/ui";
import { currencyFormatter, fetcher, nFormatter } from "@dub/utils";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { discountSummary, rewardsSummary } from "./group-summary";

export function GroupsTable() {
  const router = useRouter();
  const { id: workspaceId, slug, defaultProgramId } = useWorkspace();
  const { pagination, setPagination } = usePagination();
  const { getQueryString } = useRouterStuff();

  const {
    data: groups,
    isLoading,
    error,
  } = useSWR<GroupExtendedProps[]>(
    workspaceId &&
      defaultProgramId &&
      `/api/groups${getQueryString({
        workspaceId,
        includeExpandedFields: "true",
        sortBy: "createdAt",
        sortOrder: "asc",
      })}`,
    fetcher,
    { keepPreviousData: true },
  );

  const { groupsCount, error: countError } = useGroupsCount();

  const groupUrl = (groupSlug: string) =>
    `/${slug}/program/groups/${groupSlug}/overview`;

  const { table, ...tableProps } = useTable<GroupExtendedProps>({
    data: groups || [],
    columns: [
      {
        id: "group",
        header: "Group",
        minSize: 250,
        cell: ({ row }) => (
          <div className="flex items-center gap-2.5">
            <GroupColorCircle group={row.original} />
            <span className="truncate">{row.original.name}</span>
          </div>
        ),
      },
      {
        id: "partners",
        header: "Partners",
        cell: ({ row }) =>
          nFormatter(row.original.totalPartners, { full: true }),
      },
      {
        id: "rewards",
        header: "Rewards",
        minSize: 220,
        cell: ({ row }) => rewardsSummary(row.original) || "—",
      },
      {
        id: "discount",
        header: "Discount",
        minSize: 180,
        cell: ({ row }) => discountSummary(row.original.discount) ?? "—",
      },
      {
        id: "revenue",
        header: "Revenue",
        cell: ({ row }) =>
          currencyFormatter(row.original.totalSaleAmount, {
            trailingZeroDisplay: "stripIfInteger",
          }),
      },
    ],
    onRowClick: (row, e) => {
      const url = groupUrl(row.original.slug);
      if (e.metaKey || e.ctrlKey) window.open(url, "_blank");
      else router.push(url);
    },
    onRowAuxClick: (row) => window.open(groupUrl(row.original.slug), "_blank"),
    rowProps: (row) => ({
      onPointerEnter: () => router.prefetch(groupUrl(row.original.slug)),
    }),
    pagination,
    onPaginationChange: setPagination,
    thClassName: "border-l-0 bg-neutral-50 font-normal text-neutral-500",
    tdClassName: "border-l-0 py-3",
    className: "[&_tr:last-child>td]:border-b-transparent",
    scrollWrapperClassName: "min-h-0",
    resourceName: (p) => `group${p ? "s" : ""}`,
    rowCount: groupsCount || 0,
    loading: isLoading,
    error: error || countError ? "Failed to load groups" : undefined,
  });

  return (
    <Table
      {...tableProps}
      table={table}
      pagination={
        (groupsCount || 0) > pagination.pageSize ? pagination : undefined
      }
      rowCount={groupsCount || 0}
    />
  );
}
