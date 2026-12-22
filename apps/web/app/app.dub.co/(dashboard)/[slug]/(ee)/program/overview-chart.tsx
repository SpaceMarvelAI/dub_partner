import { formatDateTooltip } from "@/lib/analytics/format-date-tooltip";
import { editQueryString } from "@/lib/analytics/utils";
import useWorkspace from "@/lib/swr/use-workspace";
import { ProgramOverviewCard } from "@/ui/partners/overview/program-overview-card";
import { LoadingSpinner, useRouterStuff } from "@dub/ui";
import { Bars, TimeSeriesChart } from "@dub/ui/charts";
import { currencyFormatter, fetcher } from "@dub/utils";
import { useMemo } from "react";
import useSWR from "swr";
import { ExceededEventsLimit } from "../../../../../../ui/partners/overview/exceeded-events-limit";

export function OverviewChart({ queryString }: { queryString: string }) {
  const { searchParamsObj } = useRouterStuff();
  const { start, end, interval = "30d" } = searchParamsObj;
  const { exceededEvents } = useWorkspace();

  const { data: timeseries, error } = useSWR<
    { start: string; saleAmount: number }[]
  >(
    !exceededEvents &&
      `/api/analytics?${editQueryString(queryString, {
        event: "sales",
        groupBy: "timeseries",
      })}`,
    fetcher,
    { keepPreviousData: true },
  );

  const data = useMemo(
    () =>
      timeseries?.map((item) => ({
        date: new Date(item.start),
        values: { amount: item.saleAmount },
      })),
    [timeseries],
  );

  const total = data?.reduce((acc, curr) => acc + curr.values.amount, 0);

  const range = {
    start: start ? new Date(start) : undefined,
    end: end ? new Date(end) : undefined,
    interval,
  };

  return (
    <ProgramOverviewCard className="flex h-80 flex-col rounded-xl p-5">
      <div className="flex justify-between gap-3">
        <h2 className="text-content-emphasis text-base font-semibold">
          Revenue from partners
        </h2>
        {total !== undefined && (
          <span className="text-sm text-neutral-500">
            {currencyFormatter(total)} total
          </span>
        )}
      </div>

      <div className="relative min-h-0 grow">
        {exceededEvents ? (
          <ExceededEventsLimit />
        ) : error ? (
          <div className="text-content-subtle flex size-full items-center justify-center text-sm">
            Failed to load data
          </div>
        ) : !data ? (
          <div className="flex size-full items-center justify-center">
            <LoadingSpinner />
          </div>
        ) : (
          <TimeSeriesChart
            type="bar"
            data={data}
            series={[
              {
                id: "amount",
                valueAccessor: (d) => d.values.amount,
                colorClassName: "text-[#6f5bd9]",
                isActive: true,
              },
            ]}
            margin={{ top: 8, right: 0, bottom: 0, left: 0 }}
            padding={{ top: 0, bottom: 0 }}
            tooltipClassName="px-4 py-3 text-sm"
            tooltipContent={(d) => (
              <>
                <p className="text-neutral-500">
                  {formatDateTooltip(d.date, range)}
                </p>
                <p className="font-medium text-neutral-900">
                  {currencyFormatter(d.values.amount)}
                </p>
              </>
            )}
          >
            <Bars />
          </TimeSeriesChart>
        )}
      </div>
    </ProgramOverviewCard>
  );
}
