import { editQueryString, getIntervalData } from "@/lib/analytics/utils";
import { usePayoutsCount } from "@/lib/swr/use-payouts-count";
import useWorkspace from "@/lib/swr/use-workspace";
import { ProgramOverviewCard } from "@/ui/partners/overview/program-overview-card";
import { currencyFormatter, fetcher, nFormatter, pluralize } from "@dub/utils";
import useSWR from "swr";

type Totals = { clicks: number; leads: number; saleAmount: number };

// The same-length period right before the selected one (none for "all time")
function previousPeriodQuery(queryString: string) {
  const params = new URLSearchParams(queryString);
  let start = params.get("start");
  let end = params.get("end");

  if (!start || !end) {
    const interval = params.get("interval");
    if (!interval || interval === "all") return null;
    const { startDate, endDate } = getIntervalData(interval, {
      timezone: params.get("timezone") ?? undefined,
    });
    start = startDate.toISOString();
    end = endDate.toISOString();
  }

  const length = new Date(end).getTime() - new Date(start).getTime();
  params.delete("interval");
  params.set(
    "start",
    new Date(new Date(start).getTime() - length).toISOString(),
  );
  params.set("end", new Date(start).toISOString());
  return params.toString();
}

export function OverviewStats({ queryString }: { queryString: string }) {
  const { exceededEvents } = useWorkspace();

  const previousQuery = previousPeriodQuery(queryString);
  const url = (query: string) =>
    `/api/analytics?${editQueryString(query, { event: "composite" })}`;

  const { data } = useSWR<Totals>(
    !exceededEvents && url(queryString),
    fetcher,
    { keepPreviousData: true },
  );
  const { data: previous } = useSWR<Totals>(
    !exceededEvents && previousQuery && url(previousQuery),
    fetcher,
    { keepPreviousData: true },
  );

  const { payoutsCount } = usePayoutsCount({
    status: "pending",
    ignoreParams: true,
  });
  const pending = payoutsCount?.[0];

  const change = (key: keyof Totals) => {
    if (!data || !previousQuery || !previous?.[key]) return null;
    const percent = ((data[key] - previous[key]) / previous[key]) * 100;
    return {
      text: `${percent >= 0 ? "+" : ""}${percent.toFixed(1)}% vs prev.`,
      negative: percent < 0,
    };
  };

  const stats = [
    {
      label: "Revenue",
      value: data && currencyFormatter(data.saleAmount),
      note: change("saleAmount"),
    },
    {
      label: "Clicks",
      value: data && nFormatter(data.clicks, { full: true }),
      note: change("clicks"),
    },
    {
      label: "Leads",
      value: data && nFormatter(data.leads, { full: true }),
      note: change("leads"),
    },
    {
      label: "Commissions owed",
      value: pending && currencyFormatter(pending.amount),
      note: pending && {
        text: `${pending.count} ${pluralize("payout", pending.count)} pending`,
        negative: false,
      },
    },
  ];

  return (
    <div className="@2xl:grid-cols-2 @5xl:grid-cols-4 grid grid-cols-1 gap-3">
      {stats.map(({ label, value, note }) => (
        <ProgramOverviewCard key={label} className="rounded-xl p-4">
          <p className="text-sm text-neutral-500">{label}</p>
          <p className="mt-1 text-[1.625rem] font-semibold leading-8 text-neutral-900">
            {value ?? "-"}
          </p>
          <p
            className={`mt-2 h-4 text-xs ${note?.negative ? "text-red-600" : "text-green-700"}`}
          >
            {note?.text}
          </p>
        </ProgramOverviewCard>
      ))}
    </div>
  );
}
