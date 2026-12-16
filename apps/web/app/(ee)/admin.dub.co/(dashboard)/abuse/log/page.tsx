import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function TakedownAuditLogPage() {
  const logs = await prisma.takedownAuditLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
  });

  return (
    <div className="mx-auto w-full max-w-screen-lg bg-white px-5 py-6">
      <h2 className="mb-4 text-xl font-semibold">Takedown audit log</h2>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-neutral-200 text-neutral-500">
            <th className="py-2">Time</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Target</th>
            <th>Reason</th>
          </tr>
        </thead>
        <tbody>
          {logs.map((l) => (
            <tr key={l.id} className="border-b border-neutral-100 align-top">
              <td className="py-2">{l.createdAt.toISOString()}</td>
              <td>{l.actorId}</td>
              <td>{l.action}</td>
              <td>{l.targetId}</td>
              <td>{l.reason}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
