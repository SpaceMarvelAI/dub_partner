"use client";

import usePartner from "@/lib/swr/use-partner";
import usePayouts from "@/lib/swr/use-payouts";
import { usePayoutsCount } from "@/lib/swr/use-payouts-count";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { EnrolledPartnerProps, PayoutResponse } from "@/lib/types";
import { PayoutStatusBadges } from "@/ui/partners/payout-status-badges";
import {
  Button,
  LoadingSpinner,
  Popover,
  StatusBadge,
  Table,
  useCopyToClipboard,
  useTable,
} from "@dub/ui";
import { Copy, Dots, Eye, MoneyBill2 } from "@dub/ui/icons";
import { cn, currencyFormatter, fetcher, formatDate } from "@dub/utils";
import {
  BADGE_COLORS,
  PAYOUT_METHOD_LABELS,
} from "app/app.dub.co/(dashboard)/[slug]/(ee)/program/payouts/payout-table";
import { Command } from "cmdk";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";

const PAGE_SIZE = 100;

export default function ProgramPartnerPayoutsPage() {
  const { partnerId } = useParams() as { partnerId: string };
  const { partner, error } = usePartner({ partnerId });

  return partner ? (
    <PartnerPayouts partner={partner} />
  ) : (
    <div className="flex justify-center py-16">
      {error ? (
        <span className="text-content-subtle text-sm">
          Failed to load partner payouts
        </span>
      ) : (
        <LoadingSpinner />
      )}
    </div>
  );
}

function PartnerPayouts({ partner }: { partner: EnrolledPartnerProps }) {
  const router = useRouter();
  const { slug } = useWorkspace();

  const {
    payouts,
    error: payoutsError,
    loading,
  } = usePayouts({
    query: {
      partnerId: partner.id,
      pageSize: PAGE_SIZE,
      sortBy: "initiatedAt",
      sortOrder: "desc",
    },
  });

  // newest first; sorting on initiatedAt alone would put pending payouts last
  // ponytail: only sorts the newest 100 by initiatedAt, "View all" covers more
  const rows = [...(payouts ?? [])].sort(
    (a, b) => +new Date(b.createdAt) - +new Date(a.createdAt),
  );

  const payoutUrl = (id: string) => `/${slug}/program/payouts/${id}`;

  const table = useTable<PayoutResponse>({
    data: rows,
    loading,
    error: payoutsError ? "Failed to load payouts" : undefined,
    columns: [
      {
        id: "period",
        header: "Period",
        cell: ({ row }) => formatPayoutPeriod(row.original),
      },
      {
        id: "method",
        header: "Method",
        cell: ({ row }) => {
          if (row.original.mode === "external") return "External";
          const method =
            row.original.method ?? row.original.partner.defaultPayoutMethod;
          return method ? PAYOUT_METHOD_LABELS[method] : "—";
        },
      },
      {
        id: "amount",
        header: "Amount",
        cell: ({ row }) => (
          <span className="font-semibold text-neutral-900">
            {currencyFormatter(row.original.amount)}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        cell: ({ row }) => {
          const badge = PayoutStatusBadges[row.original.status];
          return badge ? (
            <StatusBadge
              icon={null}
              variant={badge.variant}
              className={cn(
                "rounded-full px-2.5",
                BADGE_COLORS[row.original.status],
              )}
            >
              {badge.label}
            </StatusBadge>
          ) : (
            "—"
          );
        },
      },
      {
        id: "paidAt",
        header: "Paid on",
        cell: ({ row }) => (
          <span className="text-neutral-500">
            {row.original.paidAt
              ? formatDate(row.original.paidAt, { month: "short" })
              : "—"}
          </span>
        ),
      },
      {
        id: "menu",
        enableHiding: false,
        size: 56,
        minSize: 56,
        maxSize: 56,
        cell: ({ row }) => (
          <PayoutRowMenu
            payoutId={row.original.id}
            href={payoutUrl(row.original.id)}
          />
        ),
      },
    ],
    onRowClick: (row, e) => {
      const url = payoutUrl(row.original.id);
      if (e.metaKey || e.ctrlKey) window.open(url, "_blank");
      else router.push(url);
    },
    onRowAuxClick: (row) => window.open(payoutUrl(row.original.id), "_blank"),
    rowProps: (row) => ({
      onPointerEnter: () => router.prefetch(payoutUrl(row.original.id)),
    }),
    resourceName: (p) => `payout${p ? "s" : ""}`,
    thClassName: "border-l-0 bg-neutral-50 text-neutral-500 font-normal",
    tdClassName: "border-l-0 py-3.5",
    className: "[&_tr:last-child>td]:border-b-transparent",
    scrollWrapperClassName: "min-h-[40px]",
    emptyState: "No payouts yet",
  });

  return (
    <div className="flex flex-col gap-4">
      <PayoutMethodCard partner={partner} />
      {payouts || payoutsError ? (
        <Table {...table} />
      ) : (
        <div className="flex justify-center py-16">
          <LoadingSpinner />
        </div>
      )}
      {payouts?.length === PAGE_SIZE && (
        <Link
          href={`/${slug}/program/payouts?partnerId=${partner.id}`}
          className="text-content-subtle hover:text-content-emphasis self-end text-sm underline"
        >
          View all payouts
        </Link>
      )}
    </div>
  );
}

function PayoutMethodCard({ partner }: { partner: EnrolledPartnerProps }) {
  const { program } = useProgram();
  const { payoutsCount } = usePayoutsCount({
    groupBy: "status",
    partnerId: partner.id,
    ignoreParams: true,
  });

  // same statuses as the "Completed" tab on the program payouts page
  const lifetimePaid = payoutsCount
    ?.filter((p) => ["processed", "sent", "completed"].includes(p.status))
    .reduce((acc, p) => acc + (p.amount ?? 0), 0);

  // mirrors getEffectivePayoutMode
  const isExternal =
    program?.payoutMode === "external" ||
    (program?.payoutMode === "hybrid" && !partner.payoutsEnabledAt);

  const method =
    partner.payoutsEnabledAt && partner.defaultPayoutMethod
      ? PAYOUT_METHOD_LABELS[partner.defaultPayoutMethod]
      : "Not connected";

  const minimum = program?.minPayoutAmount
    ? ` for balances over ${currencyFormatter(program.minPayoutAmount, {
        trailingZeroDisplay: "stripIfInteger",
      })}`
    : "";

  const { id: workspaceId } = useWorkspace();
  const { data: bank } = useSWR<{ last4: string | null }>(
    workspaceId &&
      !isExternal &&
      partner.payoutsEnabledAt &&
      partner.defaultPayoutMethod === "connect" &&
      `/api/partners/${partner.id}/payout-method?workspaceId=${workspaceId}`,
    fetcher,
  );

  return (
    <div className="border-border-subtle flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border bg-white px-5 py-3">
      <MoneyBill2 className="size-4 shrink-0 text-neutral-600" />
      <div className="min-w-0 flex-1">
        <p className="text-content-emphasis text-sm">
          Payout method: {program ? (isExternal ? "External" : method) : "—"}
          {!isExternal && bank?.last4 && ` · •••• ${bank.last4}`}
        </p>
        {program && (
          <p className="text-content-subtle text-xs">
            {!isExternal && !partner.payoutsEnabledAt
              ? "Payouts can be sent once this partner connects a payout method."
              : isExternal
                ? `Payouts are sent through your external system when you confirm them${minimum}.`
                : `Payouts are sent on the 5th of each month${minimum}.`}
          </p>
        )}
      </div>
      <p className="text-content-emphasis text-sm font-semibold">
        Lifetime paid{" "}
        {lifetimePaid === undefined ? "—" : currencyFormatter(lifetimePaid)}
      </p>
    </div>
  );
}

function PayoutRowMenu({ payoutId, href }: { payoutId: string; href: string }) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [, copyToClipboard] = useCopyToClipboard();

  const items = [
    {
      icon: Eye,
      label: "View payout",
      onSelect: () => router.push(href),
    },
    {
      icon: Copy,
      label: "Copy payout ID",
      onSelect: () => {
        copyToClipboard(payoutId);
        toast.success("Payout ID copied to clipboard");
      },
    },
  ];

  return (
    // the popover is portaled, but its clicks still bubble to the row in React
    <div className="flex justify-end" onClick={(e) => e.stopPropagation()}>
      <Popover
        openPopover={isOpen}
        setOpenPopover={setIsOpen}
        align="end"
        content={
          <Command tabIndex={0} loop className="pointer-events-auto">
            <Command.List className="flex w-screen flex-col gap-1 p-1.5 text-sm focus-visible:outline-none sm:w-auto sm:min-w-[180px]">
              {items.map(({ icon: Icon, label, onSelect }) => (
                <Command.Item
                  key={label}
                  className="flex cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-md p-2 text-sm text-neutral-600 data-[selected=true]:bg-neutral-100"
                  onSelect={() => {
                    onSelect();
                    setIsOpen(false);
                  }}
                >
                  <Icon className="size-4 shrink-0 text-neutral-500" />
                  {label}
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        }
      >
        <Button
          type="button"
          variant="outline"
          className="size-8 shrink-0 rounded-lg p-0"
          icon={<Dots className="size-4 shrink-0 text-neutral-400" />}
          aria-label="Payout actions"
        />
      </Popover>
    </div>
  );
}

// e.g. "Nov 1 – Nov 30, 2026"
function formatPayoutPeriod({ periodStart, periodEnd }: PayoutResponse) {
  if (!periodStart || !periodEnd) return "—";

  const sameYear =
    new Date(periodStart).getUTCFullYear() ===
    new Date(periodEnd).getUTCFullYear();

  return `${formatDate(periodStart, {
    month: "short",
    year: sameYear ? undefined : "numeric",
    timeZone: "utc",
  })} – ${formatDate(periodEnd, { month: "short", timeZone: "utc" })}`;
}
