import { getIP } from "@/lib/api/utils/get-ip";
import { ratelimit } from "@/lib/upstash/ratelimit";
import { sendEmail } from "@dub/email";
import { NextResponse } from "next/server";
import * as z from "zod/v4";

const schema = z.object({
  email: z.email(),
  type: z.enum(["export", "deletion", "correction", "grievance"]),
  details: z.string().max(2000).optional(),
});

// Statutory response window (days). DRAFT: confirm with counsel.
const RESPONSE_DAYS = 30;

// POST /api/legal/data-request – public data principal request, forwarded to the privacy contact (DP-14.4)
// ponytail: email-only intake, no DB tracking or identity verification step; add a DataRequest table if volume warrants.
export const POST = async (req: Request) => {
  const { success } = await ratelimit(3, "1 h").limit(
    `data-request:${await getIP()}`,
  );
  if (!success) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { email, type, details } = parsed.data;

  const to = process.env.LEGAL_PRIVACY_EMAIL;
  if (!to) {
    return NextResponse.json(
      { error: "Requests are not configured" },
      { status: 503 },
    );
  }

  const due = new Date(Date.now() + RESPONSE_DAYS * 86400000).toDateString();
  await sendEmail({
    to,
    subject: `[Data request] ${type} from ${email}`,
    text: `Type: ${type}\nRequester: ${email} (UNVERIFIED - verify identity before acting)\nReceived: ${new Date().toISOString()}\nRespond by: ${due}\n\n${details ?? ""}`,
  });

  return NextResponse.json({ ok: true });
};
