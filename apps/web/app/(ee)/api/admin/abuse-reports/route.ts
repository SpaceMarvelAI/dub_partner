import { withAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

// GET /api/admin/abuse-reports – open reports queue (oldest first)
export const GET = withAdmin(async () => {
  const reports = await prisma.abuseReport.findMany({
    where: { status: "open" },
    orderBy: { createdAt: "asc" },
    take: 100,
  });
  return NextResponse.json(reports);
});
