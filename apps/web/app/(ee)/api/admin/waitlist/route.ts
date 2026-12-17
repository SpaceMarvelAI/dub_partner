import { withAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { z } from "zod";

// GET /api/admin/waitlist - newest 200 entries
export const GET = withAdmin(async () => {
  const entries = await prisma.waitlistEntry.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, email: true, createdAt: true },
  });
  return NextResponse.json(entries);
});

// DELETE /api/admin/waitlist { id } - remove an entry
export const DELETE = withAdmin(async ({ req }) => {
  const parsed = z
    .object({ id: z.string().min(1) })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Expected { id }" }, { status: 400 });
  }
  await prisma.waitlistEntry.deleteMany({ where: { id: parsed.data.id } });
  return NextResponse.json({ success: true });
});
