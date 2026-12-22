import { editQueryString } from "@/lib/analytics/utils";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { CommissionResponse, PartnerProps } from "@/lib/types";
import { ProgramOverviewCard } from "@/ui/partners/overview/program-overview-card";
import { PartnerAvatar } from "@/ui/partners/partner-avatar";
import { LoadingSpinner } from "@dub/ui";
import { currencyFormatter, fetcher, nFormatter } from "@dub/utils";
import Link from "next/link";
import { ReactNode } from "react";
import useSWR from "swr";

export function TopPartners({ queryString }: { queryString: string }) {
  const { slug, exceededEvents } = useWorkspace();
  const { program } = useProgram();
  const byLeads = program?.primaryRewardEvent === "lead";

  const { data, error } = useSWR<
    {
      partnerId: string;
      leads: number;
      saleAmount: number;
      partner: Pick<PartnerProps, "name" | "image">;
    }[]
  >(
    !exceededEvents &&
      `/api/analytics?${editQueryString(queryString, {
        groupBy: "top_partners",
        event: byLeads ? "leads" : "sales",
      })}`,
    fetcher,
    { keepPreviousData: true },
  );

  return (
    <ListCard title="Top partners" data={data} error={error}>
      {data?.slice(0, 5).map(({ partnerId, partner, leads, saleAmount }) => (
        <Row key={partnerId} href={`/${slug}/program/partners/${partnerId}`}>
          <div className="flex min-w-0 items-center gap-3">
            <PartnerAvatar partner={partner} className="size-7" />
            <span className="truncate">{partner.name}</span>
          </div>
          <span className="font-semibold text-neutral-900">
            {byLeads
              ? nFormatter(leads, { full: true })
              : currencyFormatter(saleAmount)}
          </span>
        </Row>
      ))}
    </ListCard>
  );
}

export function RecentCommissions({ queryString }: { queryString: string }) {
  const { slug } = useWorkspace();

  const { data, error } = useSWR<CommissionResponse[]>(
    `/api/commissions?${queryString}`,
    fetcher,
    { keepPreviousData: true },
  );

  return (
    <ListCard title="Recent commissions" data={data} error={error}>
      {data?.slice(0, 5).map(({ id, partner, customer, earnings }) => (
        <Row key={id} href={`/${slug}/program/commissions/${id}`}>
          <span className="truncate">
            {partner.name}
            {customer && (
              <span className="text-neutral-400">
                {" "}
                · {customer.name || customer.email}
              </span>
            )}
          </span>
          <span className="font-semibold text-neutral-900">
            {currencyFormatter(earnings)}
          </span>
        </Row>
      ))}
    </ListCard>
  );
}

function ListCard({
  title,
  data,
  error,
  children,
}: {
  title: string;
  data?: unknown[];
  error?: unknown;
  children: ReactNode;
}) {
  return (
    <ProgramOverviewCard className="rounded-xl p-5">
      <h2 className="text-content-emphasis text-base font-semibold">{title}</h2>
      <div className="mt-3 flex min-h-60 flex-col">
        {data?.length ? (
          children
        ) : (
          <div className="text-content-subtle flex grow items-center justify-center text-sm">
            {error ? (
              "Failed to load data"
            ) : data ? (
              "Nothing to show yet"
            ) : (
              <LoadingSpinner />
            )}
          </div>
        )}
      </div>
    </ProgramOverviewCard>
  );
}

function Row({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="text-content-default hover:bg-bg-inverted/5 -mx-2 flex h-11 items-center justify-between gap-3 rounded-lg px-2 text-sm transition-colors"
    >
      {children}
    </Link>
  );
}
