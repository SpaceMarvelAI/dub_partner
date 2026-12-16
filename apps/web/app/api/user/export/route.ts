import { withSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

// GET /api/user/export – download the signed-in user's personal data as JSON (DPDP access request, DP-14.4)
// ponytail: covers the user's own account records; workspace-owned data (links, customers) stays with the workspace owner.
export const GET = withSession(async ({ session }) => {
  const userId = session.user.id;

  const [user, accounts, workspaces, partners] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        image: true,
        source: true,
        defaultWorkspace: true,
        defaultPartnerId: true,
        createdAt: true,
      },
    }),
    prisma.account.findMany({
      where: { userId },
      select: { provider: true, type: true },
    }),
    prisma.projectUsers.findMany({
      where: { userId },
      select: {
        role: true,
        createdAt: true,
        project: { select: { name: true, slug: true } },
      },
    }),
    prisma.partnerUser.findMany({
      where: { userId },
      select: { role: true, partnerId: true, createdAt: true },
    }),
  ]);

  return new NextResponse(
    JSON.stringify(
      { exportedAt: new Date(), user, accounts, workspaces, partners },
      null,
      2,
    ),
    {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": 'attachment; filename="my-data.json"',
      },
    },
  );
});
