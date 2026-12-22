"use client";

import { constructPartnerLink } from "@/lib/partners/construct-partner-link";
import useGroup from "@/lib/swr/use-group";
import usePartner from "@/lib/swr/use-partner";
import useWorkspace from "@/lib/swr/use-workspace";
import { EnrolledPartnerExtendedProps } from "@/lib/types";
import { Table, useTable } from "@dub/ui";
import { getPrettyUrl, nFormatter } from "@dub/utils";
import Link from "next/link";
import { useParams } from "next/navigation";

export default function ProgramPartnerLinksPage() {
  const { partnerId } = useParams() as { partnerId: string };
  const { partner, error } = usePartner({ partnerId });

  return <PartnerLinks partner={partner} error={Boolean(error)} />;
}

function PartnerLinks({
  partner,
  error,
}: {
  partner?: EnrolledPartnerExtendedProps;
  error: boolean;
}) {
  const { slug } = useWorkspace();
  const { group } = useGroup({
    groupIdOrSlug: partner?.groupId ?? undefined,
  });

  const table = useTable({
    data: partner?.links || [],
    columns: [
      {
        id: "shortLink",
        header: "Link",
        cell: ({ row }) => (
          <Link
            href={`/${slug}/links/${row.original.domain}/${row.original.key}`}
            target="_blank"
            className="font-semibold text-neutral-900 hover:underline"
          >
            {getPrettyUrl(
              constructPartnerLink({
                group: group ?? undefined,
                link: row.original,
              }),
            )}
          </Link>
        ),
      },
      {
        id: "url",
        header: "Destination",
        cell: ({ row }) => (
          <span className="text-neutral-500" title={row.original.url}>
            {getPrettyUrl(row.original.url)}
          </span>
        ),
      },
      {
        id: "clicks",
        header: "Clicks",
        cell: ({ row }) => nFormatter(row.original.clicks, { full: true }),
      },
      {
        id: "leads",
        header: "Leads",
        cell: ({ row }) => nFormatter(row.original.leads, { full: true }),
      },
      {
        id: "sales",
        header: "Sales",
        cell: ({ row }) => nFormatter(row.original.sales, { full: true }),
      },
    ],
    loading: !partner && !error,
    error: error ? "Failed to load partner links" : undefined,
    resourceName: (p) => `link${p ? "s" : ""}`,
    thClassName: "border-l-0 bg-neutral-50 text-neutral-500 font-normal",
    tdClassName: "border-l-0 py-3.5",
    className: "[&_tr:last-child>td]:border-b-transparent",
    scrollWrapperClassName: "min-h-0",
  });

  return <Table {...table} />;
}
