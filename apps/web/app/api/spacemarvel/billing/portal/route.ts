import { withSession } from "@/lib/auth";
import { dashboardFetch } from "@/lib/auth/spacemarvel-tokens";
import {
  dashboardErrorResponse,
  withDashboardErrors,
} from "@/lib/spacemarvel/billing";
import { NextResponse } from "next/server";

/**
 * POST /api/spacemarvel/billing/portal
 *
 * Proxies POST /api/v1/subscriptions/customer-portal/ and returns
 * { url } for the Dodo customer portal.
 */
export const POST = withSession(async ({ req, session }) => {
  const body = (await req.json().catch(() => null)) as {
    subscription_workspace_id?: string;
  } | null;
  const subscriptionWorkspaceId = body?.subscription_workspace_id;

  return withDashboardErrors(async () => {
    const response = await dashboardFetch(
      session.user.id,
      "/api/v1/subscriptions/customer-portal/",
      { method: "POST" },
      { requireJwt: true, subscriptionWorkspaceId },
    );
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return dashboardErrorResponse(data, response.status);
    }

    return NextResponse.json({ url: data?.portal_url ?? null });
  });
});
