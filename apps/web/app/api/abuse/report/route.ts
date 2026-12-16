import { prisma } from "@/lib/prisma";
import { ratelimit } from "@/lib/upstash";
import { getIP } from "@/lib/api/utils/get-ip";
import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.object({
  url: z.string().trim().url().max(1000),
  reason: z.enum(["phishing", "malware", "spam", "copyright", "other"]),
  details: z.string().trim().max(5000).optional(),
  reporterEmail: z.string().trim().email().max(255),
  reporterName: z.string().trim().max(255).optional(),
});

// POST /api/abuse/report – public (no auth), rate limited by IP
export const POST = async (req: Request) => {
  const ip = await getIP();
  const { success } = await ratelimit(5, "1 h").limit(`abuse-report:${ip}`);
  if (!success) {
    return NextResponse.json({ error: "Too many reports." }, { status: 429 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid report." }, { status: 400 });
  }
  const data = parsed.data;

  // best-effort match to a Dub link
  const link = await prisma.link.findUnique({
    where: { shortLink: data.url.replace(/\/$/, "") },
    select: { id: true },
  });

  await prisma.abuseReport.create({ data: { ...data, linkId: link?.id } });

  return NextResponse.json({ success: true });
};
