"use client";

import useCustomers from "@/lib/swr/use-customers";
import usePartner from "@/lib/swr/use-partner";
import useWorkspace from "@/lib/swr/use-workspace";
import { CustomerEnriched, EnrolledPartnerProps } from "@/lib/types";
import { CUSTOMERS_MAX_PAGE_SIZE } from "@/lib/zod/schemas/customers";
import {
  LoadingSpinner,
  Table,
  TimestampTooltip,
  buttonVariants,
  useTable,
} from "@dub/ui";
import {
  COUNTRIES,
  cn,
  currencyFormatter,
  formatDate,
  getPrettyUrl,
} from "@dub/utils";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";

export default function ProgramPartnerCustomersPage() {
  const { partnerId } = useParams() as { partnerId: string };
  const { partner, error } = usePartner({ partnerId });

  return partner ? (
    <PartnerCustomers partner={partner} />
  ) : (
    <div className="flex justify-center py-16">
      {error ? (
        <span className="text-content-subtle text-sm">
          Failed to load partner customers
        </span>
      ) : (
        <LoadingSpinner />
      )}
    </div>
  );
}

function PartnerCustomers({ partner }: { partner: EnrolledPartnerProps }) {
  const router = useRouter();
  const { slug } = useWorkspace();

  const {
    customers: data,
    error: customersError,
    loading,
  } = useCustomers({
    query: {
      partnerId: partner.id,
      includeExpandedFields: true,
      // ponytail: single page of 100, "View all" covers the rest
      pageSize: CUSTOMERS_MAX_PAGE_SIZE,
      sortBy: "createdAt",
      sortOrder: "desc",
    },
  });
  const customers = data as
    | (CustomerEnriched & { earnings?: number })[]
    | undefined;

  const { table, ...tableProps } = useTable<
    CustomerEnriched & { earnings?: number }
  >({
    data: customers || [],
    loading: loading,
    error: customersError ? "Failed to load customers" : undefined,
    columns: [
      {
        id: "customer",
        header: "Customer",
        cell: ({ row }) => {
          const { name, email } = row.original;
          return (
            <div className="leading-5">
              <p className="truncate text-neutral-900">{name || email}</p>
              {email && email !== name && (
                <p className="truncate text-xs text-neutral-500">{email}</p>
              )}
            </div>
          );
        },
      },
      {
        id: "country",
        header: "Country",
        cell: ({ row }) => {
          const country = row.original.country;
          return (country && COUNTRIES[country]) || "-";
        },
      },
      {
        id: "link",
        header: "Link",
        cell: ({ row }) => (
          <span className="text-neutral-500">
            {row.original.link
              ? getPrettyUrl(row.original.link.shortLink)
              : "-"}
          </span>
        ),
      },
      {
        id: "revenue",
        header: "Revenue",
        cell: ({ row }) => currencyFormatter(row.original.saleAmount ?? 0),
      },
      {
        id: "earnings",
        header: "Earnings",
        cell: ({ row }) => (
          <span className="font-semibold text-neutral-900">
            {row.original.earnings === undefined
              ? "-"
              : currencyFormatter(row.original.earnings)}
          </span>
        ),
      },
      {
        id: "createdAt",
        header: "Created",
        cell: ({ row }) => (
          <TimestampTooltip
            timestamp={row.original.createdAt}
            rows={["local"]}
            side="left"
            delayDuration={150}
          >
            <span className="text-neutral-500">
              {formatDate(row.original.createdAt, { month: "short" })}
            </span>
          </TimestampTooltip>
        ),
      },
    ],
    onRowClick: (row, e) => {
      const url = `/${slug}/program/customers/${row.original.id}`;
      if (e.metaKey || e.ctrlKey) window.open(url, "_blank");
      else router.push(url);
    },
    onRowAuxClick: (row) =>
      window.open(`/${slug}/program/customers/${row.original.id}`, "_blank"),
    rowProps: (row) => ({
      onPointerEnter: () =>
        router.prefetch(`/${slug}/program/customers/${row.original.id}`),
    }),
    resourceName: (p) => `customer${p ? "s" : ""}`,
    thClassName: (id) =>
      cn(
        "border-l-0 bg-neutral-50 font-normal text-neutral-500",
        id === "customer" && "w-[28%]",
        id === "country" && "w-[14%]",
        id === "link" && "w-[20%]",
      ),
    tdClassName: "border-l-0 py-3",
    scrollWrapperClassName: "min-h-0",
    emptyState: "No customers yet",
  });

  if (!customers && !customersError) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner />
      </div>
    );
  }

  return (
    <>
      <Table {...tableProps} table={table} />
      {customers?.length === CUSTOMERS_MAX_PAGE_SIZE && (
        <Link
          href={`/${slug}/program/customers?partnerId=${partner.id}`}
          target="_blank"
          className={cn(
            buttonVariants({ variant: "secondary" }),
            "mx-auto mt-4 flex h-8 w-fit items-center rounded-lg border px-3 text-sm",
          )}
        >
          View all
        </Link>
      )}
    </>
  );
}
