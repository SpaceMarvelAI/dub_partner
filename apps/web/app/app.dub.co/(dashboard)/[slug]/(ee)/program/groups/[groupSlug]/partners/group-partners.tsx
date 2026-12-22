"use client";

import useGroup from "@/lib/swr/use-group";
import usePartners from "@/lib/swr/use-partners";
import usePartnersCount from "@/lib/swr/use-partners-count";
import useWorkspace from "@/lib/swr/use-workspace";
import { EnrolledPartnerProps, GroupProps } from "@/lib/types";
import { useChangeGroupModal } from "@/ui/modals/change-group-modal";
import { PartnerAvatar } from "@/ui/partners/partner-avatar";
import { SearchBoxPersisted } from "@/ui/shared/search-box";
import {
  Button,
  LoadingSpinner,
  Popover,
  Table,
  useCopyToClipboard,
  usePagination,
  useRouterStuff,
  useTable,
} from "@dub/ui";
import { Copy, Dots, Msgs, Users } from "@dub/ui/icons";
import {
  currencyFormatter,
  fetcher,
  formatDate,
  nFormatter,
  pluralize,
} from "@dub/utils";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";

export function GroupPartners() {
  const { group } = useGroup();

  return group ? (
    <PartnersList group={group} />
  ) : (
    <div className="flex justify-center py-16">
      <LoadingSpinner />
    </div>
  );
}

function PartnersList({ group }: { group: GroupProps }) {
  const router = useRouter();
  const { id: workspaceId, slug } = useWorkspace();
  const { searchParams } = useRouterStuff();
  const { pagination, setPagination } = usePagination();
  const search = searchParams.get("search")?.trim();

  const { partners, loading, error } = usePartners({
    query: {
      groupId: group.id,
      ...(search && { search }),
      page: pagination.pageIndex,
      pageSize: pagination.pageSize,
      sortBy: "totalSaleAmount",
      sortOrder: "desc",
    },
  });
  const { partnersCount } = usePartnersCount<number>({
    groupId: group.id,
    ...(search && { search }),
    ignoreParams: true,
  });

  // date of the last group change; partners never moved joined with the program
  const { data: joined } = useSWR<Record<string, string>>(
    workspaceId && `/api/groups/${group.id}/joined?workspaceId=${workspaceId}`,
    fetcher,
  );

  const partnerUrl = (id: string) => `/${slug}/program/partners/${id}`;

  const table = useTable<EnrolledPartnerProps>({
    data: partners || [],
    loading: loading || !joined,
    error: error ? "Failed to load partners" : undefined,
    columns: [
      {
        id: "partner",
        header: "Partner",
        minSize: 240,
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-3">
            <PartnerAvatar partner={row.original} className="size-9" />
            <div className="min-w-0 leading-5">
              <p className="truncate text-neutral-900">{row.original.name}</p>
              <p className="truncate text-xs text-neutral-500">
                {row.original.email}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: "joined",
        header: "Joined group",
        cell: ({ row }) => (
          <span className="text-neutral-500">
            {formatDate(joined?.[row.original.id] ?? row.original.createdAt, {
              month: "short",
            })}
          </span>
        ),
      },
      {
        id: "clicks",
        header: "Clicks",
        cell: ({ row }) => nFormatter(row.original.totalClicks, { full: true }),
      },
      {
        id: "sales",
        header: "Sales",
        cell: ({ row }) => nFormatter(row.original.totalSales, { full: true }),
      },
      {
        id: "revenue",
        header: "Revenue",
        cell: ({ row }) =>
          currencyFormatter(row.original.totalSaleAmount, {
            trailingZeroDisplay: "stripIfInteger",
          }),
      },
      {
        id: "actions",
        size: 190,
        minSize: 190,
        cell: ({ row }) => <RowActions partner={row.original} />,
      },
    ],
    onRowClick: (row) => router.push(partnerUrl(row.original.id)),
    pagination,
    onPaginationChange: setPagination,
    thClassName: "border-l-0 bg-neutral-50 font-normal text-neutral-500",
    tdClassName: "border-l-0 py-3",
    className: "[&_tr:last-child>td]:border-b-transparent",
    scrollWrapperClassName: "min-h-[40px]",
    emptyState: "No partners found",
    rowCount: partnersCount || 0,
    resourceName: (p) => `partner${p ? "s" : ""}`,
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchBoxPersisted
          placeholder={`Search partners in ${group.name}`}
          inputClassName="h-10 md:w-72"
        />
        {partnersCount !== undefined && (
          <span className="text-sm text-neutral-500">
            {partnersCount} {pluralize("partner", partnersCount)}
          </span>
        )}
      </div>
      <Table
        {...table}
        pagination={
          (partnersCount || 0) > pagination.pageSize ? pagination : undefined
        }
        rowCount={partnersCount || 0}
      />
    </div>
  );
}

function RowActions({ partner }: { partner: EnrolledPartnerProps }) {
  const router = useRouter();
  const { slug } = useWorkspace();
  const [isOpen, setIsOpen] = useState(false);
  const [, copyToClipboard] = useCopyToClipboard();
  const { ChangeGroupModal, setShowChangeGroupModal } = useChangeGroupModal({
    partners: [partner],
  });

  const items = [
    {
      icon: Users,
      label: "View partner",
      onClick: () => router.push(`/${slug}/program/partners/${partner.id}`),
    },
    {
      icon: Msgs,
      label: "Message",
      onClick: () => router.push(`/${slug}/program/messages/${partner.id}`),
    },
    {
      icon: Copy,
      label: "Copy email",
      onClick: () =>
        toast.promise(copyToClipboard(partner.email ?? ""), {
          success: "Email copied!",
        }),
    },
  ];

  return (
    // clicks here must not open the partner row
    <div
      className="flex justify-end gap-2"
      onClick={(e) => e.stopPropagation()}
    >
      {ChangeGroupModal}
      <Button
        variant="secondary"
        text="Change group"
        className="h-8 w-fit rounded-lg px-3"
        onClick={() => setShowChangeGroupModal(true)}
      />
      <Popover
        openPopover={isOpen}
        setOpenPopover={setIsOpen}
        align="end"
        content={
          <div className="flex w-screen flex-col gap-px p-1.5 sm:w-44">
            {items.map(({ icon: Icon, label, onClick }) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onClick();
                }}
                className="flex items-center gap-2 rounded-md p-2 text-left text-sm text-neutral-600 hover:bg-neutral-100"
              >
                <Icon className="size-4 text-neutral-500" />
                {label}
              </button>
            ))}
          </div>
        }
      >
        <Button
          variant="outline"
          aria-label="Partner actions"
          icon={<Dots className="size-4 text-neutral-400" />}
          className="size-8 shrink-0 rounded-lg p-0"
        />
      </Popover>
    </div>
  );
}
