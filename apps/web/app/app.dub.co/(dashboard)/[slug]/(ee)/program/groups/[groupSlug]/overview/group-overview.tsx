"use client";

import { constructRewardAmount } from "@/lib/api/sales/construct-reward-amount";
import useGroup from "@/lib/swr/use-group";
import usePartnerGroupDefaultLinks from "@/lib/swr/use-partner-group-default-links";
import usePartners from "@/lib/swr/use-partners";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { GroupExtendedProps, GroupProps } from "@/lib/types";
import { PartnerAvatar } from "@/ui/partners/partner-avatar";
import { LoadingSpinner, Table, useTable } from "@dub/ui";
import {
  currencyFormatter,
  fetcher,
  formatDate,
  getPrettyUrl,
  nFormatter,
} from "@dub/utils";
import { Gift, Link2, Tag, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { discountSummary, saleRewardSummary } from "../../group-summary";

const money = (cents: number) =>
  currencyFormatter(cents, { trailingZeroDisplay: "stripIfInteger" });

const count = (value: number) => nFormatter(value, { full: true });

export function GroupOverview() {
  const { group } = useGroup();

  if (!group) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <div className="@container flex flex-col gap-4">
      <Stats groupId={group.id} />
      <div className="@3xl:grid-cols-[2fr_1fr] grid gap-4">
        <RevenueChart groupId={group.id} />
        <Setup group={group} />
      </div>
      <TopPartners groupId={group.id} />
    </div>
  );
}

function Stats({ groupId }: { groupId: string }) {
  const { id: workspaceId } = useWorkspace();
  const { data } = useSWR<GroupExtendedProps[]>(
    workspaceId &&
      `/api/groups?${new URLSearchParams({ workspaceId, groupIds: groupId, includeExpandedFields: "true" })}`,
    fetcher,
  );
  const totals = data?.[0];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[
        ["Partners", totals && count(totals.totalPartners)],
        ["Revenue", totals && money(totals.totalSaleAmount)],
        ["Sales", totals && count(totals.totalSales)],
        ["Commissions", totals && money(totals.totalCommissions)],
      ].map(([label, value]) => (
        <div
          key={label}
          className="border-border-subtle rounded-xl border bg-white px-4 py-3"
        >
          <p className="text-xs text-neutral-500">{label}</p>
          <p className="text-content-emphasis text-[22px] font-semibold leading-7">
            {value ?? "—"}
          </p>
        </div>
      ))}
    </div>
  );
}

function RevenueChart({ groupId }: { groupId: string }) {
  const { id: workspaceId, defaultProgramId, exceededEvents } = useWorkspace();
  const { data, error } = useSWR<{ start: string; saleAmount: number }[]>(
    workspaceId &&
      defaultProgramId &&
      !exceededEvents &&
      `/api/analytics?${new URLSearchParams({
        workspaceId,
        programId: defaultProgramId,
        groupId,
        event: "sales",
        groupBy: "timeseries",
        interval: "30d",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      })}`,
    fetcher,
  );
  const max = Math.max(1, ...(data?.map((d) => d.saleAmount) ?? []));

  return (
    <div className="border-border-subtle flex h-72 flex-col rounded-xl border bg-white p-5">
      <div className="flex justify-between gap-3">
        <h2 className="text-content-emphasis text-sm font-semibold">Revenue</h2>
        <span className="text-xs text-neutral-500">Last 30 days</span>
      </div>
      {data ? (
        <div className="mt-4 flex min-h-0 grow items-end gap-1">
          {data.map((d) => (
            <div
              key={d.start}
              title={`${formatDate(d.start, { month: "short" })}: ${money(d.saleAmount)}`}
              className="flex-1 rounded-t-sm border-t-2 border-[#6f5bd9] bg-[#d9d3f7]"
              style={{ height: `${(d.saleAmount / max) * 100}%` }}
            />
          ))}
        </div>
      ) : (
        <div className="flex grow items-center justify-center text-sm text-neutral-500">
          {exceededEvents ? (
            "Upgrade your plan to see analytics"
          ) : error ? (
            "Failed to load data"
          ) : (
            <LoadingSpinner />
          )}
        </div>
      )}
    </div>
  );
}

function Setup({ group }: { group: GroupProps }) {
  const { program } = useProgram();
  const { defaultLinks } = usePartnerGroupDefaultLinks(group.id);
  const domain = defaultLinks?.[0]?.domain ?? program?.domain;

  const duration = group.saleReward?.maxDuration;
  const sale = saleRewardSummary(group.saleReward);

  const rows = [
    {
      icon: Gift,
      label: "Sale reward",
      value: sale && `${sale}${duration ? ` for ${duration} months` : ""}`,
    },
    {
      icon: UserPlus,
      label: "Lead reward",
      value:
        group.leadReward &&
        `${constructRewardAmount(group.leadReward)} per sign-up`,
    },
    {
      icon: Tag,
      label: "Discount",
      value: discountSummary(group.discount),
    },
    {
      icon: Link2,
      label: "Referral link",
      value: domain && `${getPrettyUrl(domain)}/{partner}`,
    },
  ];

  return (
    <div className="border-border-subtle rounded-xl border bg-white p-5">
      <h2 className="text-content-emphasis text-sm font-semibold">
        Group setup
      </h2>
      <div className="mt-3 flex flex-col gap-3">
        {rows.map(({ icon: Icon, label, value }) => (
          <div key={label} className="flex items-center gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-neutral-100">
              <Icon className="size-4 text-neutral-600" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-neutral-900">{label}</p>
              <p className="truncate text-xs text-neutral-500">
                {value || "Not set"}
              </p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function TopPartners({ groupId }: { groupId: string }) {
  const router = useRouter();
  const { slug } = useWorkspace();
  const { partners, loading, error } = usePartners({
    query: {
      groupId,
      sortBy: "totalSaleAmount",
      sortOrder: "desc",
      pageSize: 4,
    },
  });

  const table = useTable({
    data: partners || [],
    loading,
    error: error ? "Failed to load partners" : undefined,
    columns: [
      {
        id: "partner",
        header: "Partner",
        cell: ({ row }) => (
          <div className="flex items-center gap-3">
            <PartnerAvatar partner={row.original} className="size-8" />
            <span className="truncate">{row.original.name}</span>
          </div>
        ),
      },
      {
        id: "clicks",
        header: "Clicks",
        cell: ({ row }) => count(row.original.totalClicks),
      },
      {
        id: "sales",
        header: "Sales",
        cell: ({ row }) => count(row.original.totalSales),
      },
      {
        id: "revenue",
        header: "Revenue",
        cell: ({ row }) => money(row.original.totalSaleAmount),
      },
    ],
    onRowClick: (row) =>
      router.push(`/${slug}/program/partners/${row.original.id}`),
    thClassName: "border-l-0 bg-neutral-50 font-normal text-neutral-500",
    tdClassName: "border-l-0 py-2.5",
    className: "[&_tr:last-child>td]:border-b-transparent",
    scrollWrapperClassName: "min-h-[40px]",
    emptyState: "No partners in this group yet",
    resourceName: (p) => `partner${p ? "s" : ""}`,
  });

  return (
    <div>
      <h2 className="text-content-emphasis mb-3 text-sm font-semibold">
        Top partners in this group
      </h2>
      <Table {...table} />
    </div>
  );
}
