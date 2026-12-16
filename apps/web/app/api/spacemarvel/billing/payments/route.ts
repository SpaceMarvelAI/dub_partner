import { withSession } from "@/lib/auth";
import { dashboardFetch } from "@/lib/auth/spacemarvel-tokens";
import {
  dashboardErrorResponse,
  withDashboardErrors,
} from "@/lib/spacemarvel/billing";
import { NextResponse } from "next/server";

/**
 * GET /api/spacemarvel/billing/payments[?workspace_id=...&page_number=1&page_size=10]
 *
 * Proxies GET /api/v1/subscriptions/payments/.
 */
export const GET = withSession(async ({ searchParams, session }) => {
  const workspaceId =
    searchParams.workspace_id ??
    searchParams.subscription_workspace_id ??
    searchParams.org_id;
  const query = new URLSearchParams({
    page_number: searchParams.page_number ?? "1",
    page_size: searchParams.page_size ?? "10",
  });

  if (workspaceId) {
    query.set("subscription_workspace_id", workspaceId);
  }

  return withDashboardErrors(async () => {
    const response = await dashboardFetch(
      session.user.id,
      `/api/v1/subscriptions/payments/?${query.toString()}`,
      { method: "GET" },
      { requireJwt: true, workspaceId },
    );
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return dashboardErrorResponse(data, response.status);
    }

    return NextResponse.json(data ?? {});
  });
});
