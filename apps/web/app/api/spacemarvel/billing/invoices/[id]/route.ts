import { withSession } from "@/lib/auth";
import { dashboardFetch } from "@/lib/auth/spacemarvel-tokens";
import {
  dashboardErrorResponse,
  withDashboardErrors,
} from "@/lib/spacemarvel/billing";
import { NextResponse } from "next/server";

/**
 * GET /api/spacemarvel/billing/invoices/[id][?workspace_id=...]
 *
 * The dashboard's GET /api/v1/subscriptions/payments/{id}/invoice/ redirects
 * to the Dodo-hosted PDF. fetch follows that redirect, and we stream the
 * result back as a download.
 */
export const GET = withSession(async ({ params, searchParams, session }) => {
  const workspaceId =
    searchParams.workspace_id ??
    searchParams.subscription_workspace_id ??
    searchParams.org_id;
  const invoiceId = params.id;

  return withDashboardErrors(async () => {
    const response = await dashboardFetch(
      session.user.id,
      `/api/v1/subscriptions/payments/${encodeURIComponent(invoiceId)}/invoice/`,
      { method: "GET" },
      { requireJwt: true, workspaceId },
    );

    if (!response.ok) {
      const data = await response.json().catch(() => null);
      return dashboardErrorResponse(data, response.status);
    }

    return new NextResponse(response.body, {
      status: 200,
      headers: {
        // Never trust the upstream type: always a PDF download, no sniffing.
        "content-type": "application/pdf",
        "x-content-type-options": "nosniff",
        "content-disposition": `attachment; filename="invoice-${String(invoiceId).replace(/[^A-Za-z0-9_-]/g, "") || "download"}.pdf"`,
      },
    });
  });
});
