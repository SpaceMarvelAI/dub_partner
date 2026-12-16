import { getIP } from "@/lib/api/utils/get-ip";
import { prisma } from "@/lib/prisma";
import { assertRateLimit } from "@/lib/upstash/assert-rate-limit";
import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.object({ email: z.string().trim().toLowerCase().email().max(255) });

// POST /api/waitlist – public (no auth), rate limited by IP
export const POST = async (req: Request) => {
  try {
    await assertRateLimit({
      policy: { attempts: 5, window: "1 h", keyPrefix: "rl:waitlist:ip" },
      identifier: await getIP(),
    });
  } catch (error: any) {
    if (error?.code === "rate_limit_exceeded") {
      return NextResponse.json({ error: error.message }, { status: 429 });
    }
    throw error;
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid email." }, { status: 400 });
  }

  // idempotent: re-submitting the same email is a no-op success
  await prisma.waitlistEntry.upsert({
    where: { email: parsed.data.email },
    create: { email: parsed.data.email },
    update: {},
  });

  return NextResponse.json({ success: true });
};
