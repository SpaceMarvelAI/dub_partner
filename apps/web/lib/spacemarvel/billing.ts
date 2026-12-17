import { SpaceMarvelReconnectError } from "@/lib/auth/spacemarvel-tokens";
import { NextResponse } from "next/server";

/**
 * Shared plumbing for the SpaceMarvel billing proxy routes.
 *
 * Never returns tokens: only the Dashboard's own JSON (or its error message)
 * reaches the browser.
 */

/** SPACEMARVEL_BILLING=true moves dub's own subscription billing here. */
export function spaceMarvelBillingMoved(): NextResponse | null {
  if (process.env.SPACEMARVEL_BILLING !== "true") {
    return null;
  }

  return NextResponse.json(
    { error: "billing_moved", use: "/api/spacemarvel/billing" },
    { status: 410 },
  );
}

function errorMessage(data: unknown): string {
  if (data && typeof data === "object") {
    for (const key of ["error", "detail", "message"] as const) {
      const value = (data as Record<string, unknown>)[key];

      if (typeof value === "string" && value) {
        return value;
      }
    }
  }

  return "SpaceMarvel dashboard error";
}

/**
 * Pass a Dashboard 4xx through with its message; collapse 5xx/network
 * failures into a 502 (never leak upstream internals).
 */
export function dashboardErrorResponse(
  data: unknown,
  status: number,
): NextResponse {
  const message = errorMessage(data);

  if (status >= 400 && status < 500) {
    return NextResponse.json({ error: message }, { status });
  }

  return NextResponse.json(
    { error: "spacemarvel_dashboard_error", message },
    { status: 502 },
  );
}

/** Map a dead Dashboard credential to the reconnect error the frontend knows. */
export async function withDashboardErrors(
  handler: () => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof SpaceMarvelReconnectError) {
      return NextResponse.json(
        { error: "spacemarvel_reconnect" },
        { status: 401 },
      );
    }

    throw error;
  }
}
