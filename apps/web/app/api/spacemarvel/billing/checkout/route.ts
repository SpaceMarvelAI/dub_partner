import { withSession } from "@/lib/auth";
import { dashboardFetch } from "@/lib/auth/spacemarvel-tokens";
import {
  dashboardErrorResponse,
  withDashboardErrors,
} from "@/lib/spacemarvel/billing";
import { NextResponse } from "next/server";
import * as z from "zod/v4";

const checkoutSchema = z.object({
  // `plan`/`interval` are our names; `tier`/`billing_period` are the
  // dashboard's. Both accepted, the dashboard names win when both are sent.
  plan: z.string().min(1).optional(),
  tier: z.string().min(1).optional(),
  interval: z.enum(["monthly", "yearly"]).optional(),
  billing_period: z.enum(["monthly", "yearly"]).optional(),
  workspace_id: z.string().optional(),
  subscription_workspace_id: z.string().optional(),
  org_id: z.string().optional(),
  preview: z.boolean().optional(),
  billing_address: z.record(z.string(), z.string()).optional(),
  addon_credits: z.number().optional(),
  referral_code: z.string().optional(),
});

/**
 * POST /api/spacemarvel/billing/checkout
 *
 * Proxies POST /api/v1/subscriptions/activate/ and returns the Dodo
 * checkout URL. Plan changes only apply once the dashboard's Dodo webhook
 * confirms payment.
 */
export const POST = withSession(async ({ req, session }) => {
  const parsed = checkoutSchema.safeParse(await req.json().catch(() => null));

  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_request", message: parsed.error.issues[0]?.message },
      { status: 400 },
    );
  }

  const body = parsed.data;
  const tier = body.tier ?? body.plan;

  if (!tier) {
    return NextResponse.json({ error: "plan is required" }, { status: 400 });
  }

  const workspaceId =
    body.workspace_id ?? body.subscription_workspace_id ?? body.org_id;

  const dashboardBody = {
    tier,
    billing_period: body.billing_period ?? body.interval ?? "monthly",
    ...(workspaceId && { subscription_workspace_id: workspaceId }),
    ...(body.preview !== undefined && { preview: body.preview }),
    ...(body.billing_address && { billing_address: body.billing_address }),
    ...(body.addon_credits !== undefined && {
      addon_credits: body.addon_credits,
    }),
    ...(body.referral_code && { referral_code: body.referral_code }),
  };

  return withDashboardErrors(async () => {
    const response = await dashboardFetch(
      session.user.id,
      "/api/v1/subscriptions/activate/",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(dashboardBody),
      },
      { requireJwt: true, workspaceId },
    );
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return dashboardErrorResponse(data, response.status);
    }

    return NextResponse.json({
      ...(data ?? {}),
      checkout_url: data?.checkout_url ?? data?.payment_link ?? null,
    });
  });
});
