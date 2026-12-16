import { withSession } from "@/lib/auth";
import { syncSpaceMarvelPlanClaims } from "@/lib/auth/spacemarvel-profile";
import { dashboardFetch } from "@/lib/auth/spacemarvel-tokens";
import {
  dashboardErrorResponse,
  withDashboardErrors,
} from "@/lib/spacemarvel/billing";
import { NextResponse } from "next/server";

/**
 * GET /api/spacemarvel/billing/status[?workspace_id=...]
 *
 * Proxies GET /api/v1/subscriptions/status/ with the Dashboard JWT and
 * mirrors the returned plan onto the local User row.
 */
export const GET = withSession(async ({ searchParams, session }) => {
  const workspaceId =
    searchParams.workspace_id ??
    searchParams.subscription_workspace_id ??
    searchParams.org_id;

  return withDashboardErrors(async () => {
    const query = workspaceId
      ? `?subscription_workspace_id=${encodeURIComponent(workspaceId)}`
      : "";
    const response = await dashboardFetch(
      session.user.id,
      `/api/v1/subscriptions/status/${query}`,
      { method: "GET" },
      { requireJwt: true, workspaceId },
    );
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      return dashboardErrorResponse(data, response.status);
    }

    // Status carries no role, so it only refreshes the user's own plan fields; dub workspace
    // plans change only at a sign-in that proves Dashboard ownership.
    await syncSpaceMarvelPlanClaims(
      session.user.id,
      { plan: data?.plan, subscription_workspace_id: data?.org_id },
      { mapWorkspaces: false },
    );

    return NextResponse.json(data ?? {});
  });
});
