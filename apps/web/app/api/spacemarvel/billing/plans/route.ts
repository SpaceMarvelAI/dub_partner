import { withSession } from "@/lib/auth";
import { spaceMarvelOidcSettings } from "@/lib/auth/spacemarvel-oidc";
import { dashboardErrorResponse } from "@/lib/spacemarvel/billing";
import { NextResponse } from "next/server";

/**
 * GET /api/spacemarvel/billing/plans
 *
 * Proxies the dashboard's public plan catalogue
 * (GET /api/v1/subscriptions/plans/). No dashboard token is needed.
 */
export const GET = withSession(async () => {
  const baseUrl = spaceMarvelOidcSettings.dashboardBaseUrl;

  if (!baseUrl) {
    return NextResponse.json(
      { error: "spacemarvel_not_configured" },
      { status: 503 },
    );
  }

  const response = await fetch(`${baseUrl}/api/v1/subscriptions/plans/`, {
    cache: "no-store",
  });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    return dashboardErrorResponse(data, response.status);
  }

  return NextResponse.json(data ?? {});
});
