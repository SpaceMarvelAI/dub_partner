import { withSession } from "@/lib/auth";
import { dashboardFetch } from "@/lib/auth/spacemarvel-tokens";
import {
  dashboardErrorResponse,
  withDashboardErrors,
} from "@/lib/spacemarvel/billing";
import { NextResponse } from "next/server";

/**
 * POST /api/spacemarvel/billing/cancel
 *
 * Proxies POST /api/v1/subscriptions/cancel/. Access continues until the end
 * of the paid period; the dashboard downgrades on its Dodo webhook.
 */
export const POST = withSession(async ({ req, session }) => {
  const body = (await req.json().catch(() => null)) as {
    subscription_workspace_id?: string;
    reason?: string;
    reason_detail?: string;
  } | null;
  const subscriptionWorkspaceId = body?.subscription_workspace_id;

  const dashboardBody = {
    ...(subscriptionWorkspaceId && {
      subscription_workspace_id: subscriptionWorkspaceId,
    }),
    ...(body?.reason && { reason: body.reason }),
    ...(body?.reason_detail && { reason_detail: body.reason_detail }),
  };

  return withDashboardErrors(async () => {
    const response = await dashboardFetch(
      session.user.id,
      "/api/v1/subscriptions/cancel/",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(dashboardBody),
      },
      { requireJwt: true, subscriptionWorkspaceId },
    );
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return dashboardErrorResponse(data, response.status);
    }

    return NextResponse.json(data ?? {});
  });
});
