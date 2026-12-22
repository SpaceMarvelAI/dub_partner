"use client";

import { usePayoutsCount } from "@/lib/swr/use-payouts-count";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import {
  TREMENDOUS_MAX_PAYOUT_AMOUNT_CENTS,
  TREMENDOUS_MIN_PAYOUT_AMOUNT_CENTS,
} from "@/lib/tremendous/constants";
import { PayoutResponse } from "@/lib/types";
import { ExternalPayoutsIndicator } from "@/ui/partners/external-payouts-indicator";
import { PayoutStatusBadges } from "@/ui/partners/payout-status-badges";
import { AnimatedEmptyState } from "@/ui/shared/animated-empty-state";
import {
  Button,
  DynamicTooltipWrapper,
  StatusBadge,
  Table,
  Tooltip,
  TooltipContent,
  usePagination,
  useRouterStuff,
  useTable,
} from "@dub/ui";
import { MoneyBill2 } from "@dub/ui/icons";
import {
  cn,
  currencyFormatter,
  formatDate,
  nFormatter,
  pluralize,
} from "@dub/utils";
import { formatPeriod } from "@dub/utils/src/functions/datetime";
import { fetcher } from "@dub/utils/src/functions/fetcher";
import {
  PartnerPayoutMethod,
  PayoutStatus,
  ProgramPayoutMode,
} from "@prisma/client";
import { ColumnDef } from "@tanstack/react-table";
import { CircleAlert, Clock } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useMemo } from "react";
import useSWR from "swr";

/** Matches server `getPayoutEligibilityFilter` and in-table warnings in `AmountRowItem`. */
function isPayoutEligibleForBatchConfirm(
  payout: PayoutResponse,
  {
    minPayoutAmount,
    programPayoutMode,
  }: {
    minPayoutAmount: number;
    programPayoutMode: ProgramPayoutMode;
  },
) {
  if (payout.status !== PayoutStatus.pending) {
    return false;
  }

  if (payout.amount < minPayoutAmount) {
    return false;
  }

  // Derive effective mode the same way server does
  const effectiveMode = payout.partner.payoutsEnabledAt
    ? "internal"
    : programPayoutMode === "hybrid" || programPayoutMode === "external"
      ? "external"
      : programPayoutMode;

  if (effectiveMode === "external" && !payout.partner?.tenantId) {
    return false;
  }
  if (effectiveMode === "internal" && !payout.partner?.payoutsEnabledAt) {
    return false;
  }

  if (
    payout.partner.defaultPayoutMethod === PartnerPayoutMethod.tremendous &&
    (payout.amount < TREMENDOUS_MIN_PAYOUT_AMOUNT_CENTS ||
      payout.amount > TREMENDOUS_MAX_PAYOUT_AMOUNT_CENTS)
  ) {
    return false;
  }

  return true;
}

const PAYOUTS_MAX_PAGE_SIZE = 50;

export type PayoutSelection = {
  ids: string[];
  amount: number;
  all: boolean;
};

export const PAYOUT_METHOD_LABELS: Record<PartnerPayoutMethod, string> = {
  connect: "Bank transfer",
  stablecoin: "Stablecoin",
  paypal: "PayPal",
  tremendous: "Gift card",
};

const PAYOUT_TABS = [
  { id: "pending", label: "Pending", statuses: ["pending"] },
  { id: "processing", label: "Processing", statuses: ["processing"] },
  {
    id: "completed",
    label: "Completed",
    statuses: ["processed", "sent", "completed"],
  },
  { id: "failed", label: "Failed", statuses: ["failed"] },
];

const MIN_GIFT_CARD_PAYOUT_AMOUNT = currencyFormatter(
  TREMENDOUS_MIN_PAYOUT_AMOUNT_CENTS,
  {
    trailingZeroDisplay: "stripIfInteger",
  },
);
const MAX_GIFT_CARD_PAYOUT_AMOUNT = currencyFormatter(
  TREMENDOUS_MAX_PAYOUT_AMOUNT_CENTS,
  {
    trailingZeroDisplay: "stripIfInteger",
  },
);

const TAB_SORT: Record<string, { sortBy: string; sortOrder: "asc" | "desc" }> =
  {
    processing: { sortBy: "initiatedAt", sortOrder: "desc" },
    completed: { sortBy: "paidAt", sortOrder: "desc" },
    failed: { sortBy: "initiatedAt", sortOrder: "asc" },
  };

const shortDate = (date?: Date | string | null) =>
  date ? formatDate(date, { month: "short" }) : "-";

export const BADGE_COLORS: Partial<Record<PayoutStatus, string>> = {
  pending: "bg-amber-100 text-amber-800",
  processing: "bg-violet-100 text-violet-700",
  completed: "bg-green-100 text-green-700",
  failed: "bg-red-100 text-red-700",
};

export function PayoutTable({
  onSelectionChange,
}: {
  onSelectionChange: (selection: PayoutSelection) => void;
}) {
  const router = useRouter();
  const { queryParams, searchParamsObj, getQueryString } = useRouterStuff();

  const {
    id: workspaceId,
    slug: workspaceSlug,
    defaultProgramId,
  } = useWorkspace();

  const { program } = useProgram();

  // links filtered to one partner or invoice show every status
  const status =
    searchParamsObj.status ??
    (searchParamsObj.partnerId || searchParamsObj.invoiceId
      ? undefined
      : "pending");
  const isPendingTab = status === "pending";

  const sort = TAB_SORT[status ?? ""] ?? {
    sortBy: "amount",
    sortOrder: "desc" as const,
  };

  const { payoutsCount, error: countError } = usePayoutsCount({
    groupBy: "status",
  });
  const statuses =
    PAYOUT_TABS.find((tab) => tab.id === status)?.statuses ??
    (status ? [status] : undefined);
  const rowCount =
    payoutsCount
      ?.filter((p) => !statuses || statuses.includes(p.status))
      .reduce((acc, p) => acc + p.count, 0) ?? 0;

  const {
    data: payouts,
    error,
    isLoading,
  } = useSWR<PayoutResponse[]>(
    defaultProgramId
      ? `/api/payouts${getQueryString(
          {
            workspaceId,
            pageSize: PAYOUTS_MAX_PAGE_SIZE,
            ...sort,
            ...(status && { status }),
            ...(status === "completed" && { includeSent: "true" }),
          },
          {
            exclude: [
              "payoutId",
              "selectedPayoutId",
              "selectedPayoutIds",
              "excludedPayoutIds",
              "confirmPayouts",
            ],
          },
        )}`
      : undefined,
    fetcher,
    {
      keepPreviousData: true,
    },
  );

  const { pagination, setPagination } = usePagination(PAYOUTS_MAX_PAGE_SIZE);

  const eligibilityCtx = {
    minPayoutAmount: program?.minPayoutAmount ?? 0,
    programPayoutMode: program?.payoutMode ?? "internal",
  };

  // every payout that can be confirmed starts out checked
  const eligibleIds = (payouts ?? [])
    .filter((p) => isPayoutEligibleForBatchConfirm(p, eligibilityCtx))
    .map((p) => p.id)
    .join(",");
  const selectedRows = useMemo(
    () =>
      Object.fromEntries(
        eligibleIds
          .split(",")
          .filter(Boolean)
          .map((id) => [id, true]),
      ),
    [eligibleIds],
  );

  const columns = useMemo<ColumnDef<PayoutResponse, any>[]>(
    () => [
      {
        id: "partner",
        header: "Partner",
        cell: ({ row }) => row.original.partner.name,
      },
      {
        id: "period",
        header: "Period",
        cell: ({ row }) => (
          <span className="text-neutral-500">{formatPeriod(row.original)}</span>
        ),
      },
      {
        id: "method",
        header: "Method",
        cell: ({ row }) => {
          const method =
            row.original.method ?? row.original.partner.defaultPayoutMethod;
          return method ? PAYOUT_METHOD_LABELS[method] : "-";
        },
      },
      ...(status === "processing"
        ? [
            {
              id: "initiatedAt",
              header: "Initiated",
              cell: ({ row }) => shortDate(row.original.initiatedAt),
            },
          ]
        : []),
      ...(status === "completed"
        ? [
            {
              id: "paidAt",
              header: "Paid on",
              cell: ({ row }) => shortDate(row.original.paidAt),
            },
          ]
        : []),
      ...(status === "failed"
        ? [
            {
              id: "reason",
              header: "Reason",
              cell: ({ row }) => (
                <span
                  className="text-red-700"
                  title={row.original.failureReason ?? undefined}
                >
                  {row.original.failureReason || "Unknown"}
                </span>
              ),
            },
          ]
        : []),
      {
        id: "amount",
        header: "Amount",
        cell: ({ row }) => (
          <span className="font-semibold text-neutral-900">
            <AmountRowItem payout={row.original} />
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
            "-"
          );
        },
      },
      ...(status === "failed"
        ? [
            {
              id: "action",
              header: "Action",
              cell: () => (
                <Button
                  variant="secondary"
                  text="Retry"
                  className="h-8 w-fit rounded-lg px-4"
                  disabledTooltip="Only the partner can retry a failed payout, from their partner portal."
                />
              ),
            },
          ]
        : []),
    ],
    [status],
  );

  const { table, ...tableProps } = useTable<PayoutResponse>({
    data: payouts || [],
    loading: isLoading,
    error: error || countError ? "Failed to load payouts" : undefined,
    columns,
    pagination,
    onPaginationChange: setPagination,
    onRowClick: (row, e) => {
      const url = `/${workspaceSlug}/program/payouts/${row.original.id}`;
      if (e.metaKey || e.ctrlKey) window.open(url, "_blank");
      else router.push(url);
    },
    onRowAuxClick: (row) =>
      window.open(
        `/${workspaceSlug}/program/payouts/${row.original.id}`,
        "_blank",
      ),
    rowProps: (row) => ({
      onPointerEnter: () =>
        router.prefetch(`/${workspaceSlug}/program/payouts/${row.original.id}`),
    }),
    getRowId: (row) => row.id,
    ...(isPendingTab && {
      selectedRows,
      onRowSelectionChange: (rows) => {
        const selected = rows
          .map((r) => r.original)
          .filter((p) => isPayoutEligibleForBatchConfirm(p, eligibilityCtx));
        onSelectionChange({
          ids: selected.map((p) => p.id),
          amount: selected.reduce((acc, p) => acc + p.amount, 0),
          // untouched selection over several pages means "everything"
          all:
            rowCount > PAYOUTS_MAX_PAGE_SIZE &&
            selected.map((p) => p.id).join(",") === eligibleIds,
        });
      },
    }),
    thClassName: "border-l-0 bg-neutral-50 text-neutral-500 font-normal",
    tdClassName: "border-l-0 py-3.5",
    resourceName: (p) => `payout${p ? "s" : ""}`,
    rowCount,
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="flex w-fit gap-1 rounded-xl bg-neutral-100 p-1">
        {PAYOUT_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() =>
              queryParams({
                set: {
                  status: tab.id,
                  ...(tab.id === "completed" && { includeSent: "true" }),
                },
                del: [
                  "page",
                  "partnerId",
                  "invoiceId",
                  ...(tab.id === "completed" ? [] : ["includeSent"]),
                ],
              })
            }
            className={cn(
              "rounded-lg px-4 py-1.5 text-sm transition-colors",
              status === tab.id
                ? "bg-white font-semibold text-neutral-900 shadow-sm"
                : "text-neutral-500 hover:text-neutral-900",
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {!isPendingTab && status && (
        <PayoutSummary status={status} payouts={payouts} />
      )}
      {payouts?.length !== 0 ? (
        <Table
          {...tableProps}
          table={table}
          pagination={rowCount > PAYOUTS_MAX_PAGE_SIZE ? pagination : undefined}
          rowCount={rowCount}
          hideSelectionToolbar
          scrollWrapperClassName="min-h-0"
        />
      ) : (
        <AnimatedEmptyState
          title="No payouts found"
          description={`You have no ${status ?? ""} payouts.`}
          cardContent={() => (
            <>
              <MoneyBill2 className="size-4 text-neutral-700" />
              <div className="h-2.5 w-24 min-w-0 rounded-sm bg-neutral-200" />
            </>
          )}
        />
      )}
    </div>
  );
}

function PayoutSummary({
  status,
  payouts,
}: {
  status: string;
  payouts?: PayoutResponse[];
}) {
  const isCompleted = status === "completed";
  const { payoutsCount } = usePayoutsCount({
    groupBy: "status",
    ignoreParams: true,
    ...(isCompleted && {
      initiatedAfter: new Date(new Date().getFullYear(), 0, 1),
    }),
  });

  const statuses = PAYOUT_TABS.find((tab) => tab.id === status)?.statuses ?? [];
  const totals = payoutsCount
    ?.filter((p) => statuses.includes(p.status))
    .reduce(
      (acc, p) => ({
        count: acc.count + p.count,
        amount: acc.amount + (p.amount ?? 0),
      }),
      { count: 0, amount: 0 },
    );

  // payouts arrive sorted so the first one is the date each card needs
  const first = payouts?.[0];
  const [amountLabel, dateLabel, date] =
    status === "processing"
      ? [
          "In processing",
          "Expected by",
          first?.initiatedAt && addBusinessDays(first.initiatedAt, 3),
        ]
      : status === "completed"
        ? ["Paid this year", "Last payout", first?.paidAt]
        : ["Failed amount", "Oldest failure", first?.initiatedAt];

  const cards = [
    [amountLabel, totals && currencyFormatter(totals.amount)],
    ["Payouts", totals && nFormatter(totals.count, { full: true })],
    [dateLabel, payouts && shortDate(date)],
  ];

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        {cards.map(([label, value]) => (
          <div
            key={label}
            className="border-border-subtle rounded-xl border bg-white px-5 py-4"
          >
            <p className="text-sm text-neutral-500">{label}</p>
            <p className="text-2xl font-semibold text-neutral-900">
              {value ?? "-"}
            </p>
          </div>
        ))}
      </div>
      {status === "processing" && (
        <p className="flex items-center gap-3 rounded-xl bg-blue-50 px-5 py-3.5 text-sm text-blue-800">
          <Clock className="size-4 shrink-0" />
          Payouts in processing usually arrive within 1–3 business days. Bank
          transfers can take up to 5.
        </p>
      )}
      {status === "failed" && !!totals?.count && (
        <p className="flex items-center gap-3 rounded-xl bg-red-50 px-5 py-3.5 text-sm text-red-700">
          <CircleAlert className="size-4 shrink-0" />
          {totals.count} {pluralize("payout", totals.count)} failed. Ask the
          partners to update their payout details, then retry.
        </p>
      )}
    </>
  );
}

function addBusinessDays(date: Date | string, days: number) {
  const result = new Date(date);
  while (days > 0) {
    result.setDate(result.getDate() + 1);
    if (result.getDay() % 6 !== 0) days--;
  }
  return result;
}

function AmountRowItem({
  payout,
}: {
  payout: Pick<PayoutResponse, "amount" | "status" | "mode" | "partner">;
}) {
  const { slug } = useParams();
  const { program } = useProgram();

  const minPayoutAmount = program?.minPayoutAmount || 0;
  const display = currencyFormatter(payout.amount);

  if (payout.status === PayoutStatus.pending) {
    if (payout.amount < minPayoutAmount) {
      return (
        <Tooltip
          content={
            <TooltipContent
              title={`Your program's minimum payout amount is ${currencyFormatter(
                minPayoutAmount,
              )}. This payout will be accrued and processed during the next payout period.`}
              cta="Update minimum payout amount"
              href={`/${slug}/program/payouts?status=pending`}
              target="_blank"
            />
          }
        >
          <span className="cursor-help truncate text-neutral-400 underline decoration-dotted underline-offset-2">
            {display}
          </span>
        </Tooltip>
      );
    }

    if (payout.mode === "external") {
      return (
        <div className="flex items-center gap-1.5">
          <DynamicTooltipWrapper
            tooltipProps={{
              content: payout.partner?.tenantId ? undefined : (
                <TooltipContent
                  title="This partner does not have a tenant ID configured, which is required to process external payouts."
                  cta="Learn more"
                  href="http://dub.co/docs/partners/external-payouts"
                  target="_blank"
                />
              ),
            }}
          >
            <span
              className={cn(
                "truncate",
                payout.partner?.tenantId
                  ? "text-neutral-700"
                  : "text-neutral-400 underline decoration-dotted underline-offset-2",
              )}
            >
              {display}
            </span>
          </DynamicTooltipWrapper>
          {payout.partner?.tenantId && <ExternalPayoutsIndicator />}
        </div>
      );
    }

    if (payout.mode === "internal" && !payout.partner?.payoutsEnabledAt) {
      return (
        <Tooltip content="This partner has not [connected a bank account](https://dub.co/help/article/receiving-payouts) to receive payouts yet, which means they won't be able to receive payouts from your program.">
          <span className="cursor-help truncate text-neutral-400 underline decoration-dotted underline-offset-2">
            {display}
          </span>
        </Tooltip>
      );
    }

    if (
      payout.partner.defaultPayoutMethod === PartnerPayoutMethod.tremendous &&
      (payout.amount < TREMENDOUS_MIN_PAYOUT_AMOUNT_CENTS ||
        payout.amount > TREMENDOUS_MAX_PAYOUT_AMOUNT_CENTS)
    ) {
      return (
        <Tooltip
          content={`This payout ${payout.amount < TREMENDOUS_MIN_PAYOUT_AMOUNT_CENTS ? `is below the minimum amount (${MIN_GIFT_CARD_PAYOUT_AMOUNT})` : `exceeds the ${MAX_GIFT_CARD_PAYOUT_AMOUNT} cap`} for gift card payouts. The partner must connect another payout method to receive this payout.`}
        >
          <span className="cursor-help truncate text-neutral-400 underline decoration-dotted underline-offset-2">
            {display}
          </span>
        </Tooltip>
      );
    }
  }

  return display;
}
