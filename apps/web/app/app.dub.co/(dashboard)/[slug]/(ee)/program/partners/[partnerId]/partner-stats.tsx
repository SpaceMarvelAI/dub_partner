import { EnrolledPartnerExtendedProps } from "@/lib/types";
import { currencyFormatter, nFormatter } from "@dub/utils";

export function PartnerStats({
  partner,
  error,
}: {
  partner?: EnrolledPartnerExtendedProps;
  error?: boolean;
}) {
  const count = (value: number) => nFormatter(value, { full: true });

  const stats = [
    ["Clicks", partner && count(partner.totalClicks)],
    ["Leads", partner && count(partner.totalLeads)],
    ["Sales", partner && count(partner.totalSales)],
    [
      "Earnings",
      partner &&
        currencyFormatter(partner.totalCommissions, {
          trailingZeroDisplay: "stripIfInteger",
        }),
    ],
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {stats.map(([label, value]) => (
        <div
          key={label}
          className="border-border-subtle rounded-xl border bg-white px-4 py-3"
        >
          <p className="text-xs text-neutral-500">{label}</p>
          {value === undefined && !error ? (
            <div className="my-1 h-5 w-16 animate-pulse rounded-md bg-neutral-200" />
          ) : (
            <p className="text-content-emphasis text-[22px] font-semibold leading-7">
              {value ?? "-"}
            </p>
          )}
        </div>
      ))}
    </div>
  );
}
