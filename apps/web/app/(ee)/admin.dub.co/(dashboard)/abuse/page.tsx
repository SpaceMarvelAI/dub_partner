import { prisma } from "@/lib/prisma";
import { ReportActions } from "./report-actions";

export const dynamic = "force-dynamic";

export default async function AdminAbusePage() {
  const reports = await prisma.abuseReport.findMany({
    where: { status: "open" },
    orderBy: { createdAt: "asc" },
    take: 100,
  });

  return (
    <div className="mx-auto w-full max-w-screen-md divide-y divide-neutral-200 bg-white">
      <h2 className="px-5 py-6 text-xl font-semibold">
        Abuse reports ({reports.length} open)
      </h2>
      {reports.map((r) => (
        <div key={r.id} className="flex flex-col gap-2 px-5 py-6 text-sm">
          <div className="font-medium">{r.url}</div>
          <div className="text-neutral-500">
            {r.reason} · {r.reporterEmail} · {r.createdAt.toISOString()}
          </div>
          {r.details && <p className="text-neutral-700">{r.details}</p>}
          <ReportActions id={r.id} matched={!!r.linkId} />
        </div>
      ))}
    </div>
  );
}
