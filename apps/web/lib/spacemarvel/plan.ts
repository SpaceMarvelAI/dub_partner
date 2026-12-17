/**
 * SpaceMarvel plan mapping helpers.
 *
 * SPACEMARVEL_PLAN_MAP (e.g. "starter=business,growth=advanced") is OFF by
 * default. When unset, dub never touches Project.plan and nobody is marked
 * lapsed - the current "everyone is enterprise" behaviour stays.
 */

export function parseSpaceMarvelPlanMap(
  value?: string | null,
): Record<string, string> {
  const map: Record<string, string> = {};

  for (const entry of (value ?? "").split(",")) {
    const [from, to] = entry.split("=").map((part) => part.trim());

    if (from && to) {
      map[from.toLowerCase()] = to;
    }
  }

  return map;
}

export function isSpaceMarvelPlanMapEnabled(
  value: string | undefined = process.env.SPACEMARVEL_PLAN_MAP,
): boolean {
  return Object.keys(parseSpaceMarvelPlanMap(value)).length > 0;
}

/**
 * Whether a workspace request must be refused because the SpaceMarvel
 * subscription lapsed. Reads stay allowed, and the SpaceMarvel billing routes
 * must stay reachable so the user can pay.
 */
export function isLapsedWriteBlocked({
  lapsed,
  method,
  pathname,
  planMapEnabled,
}: {
  lapsed: boolean;
  method: string;
  pathname: string;
  planMapEnabled: boolean;
}): boolean {
  if (!planMapEnabled || !lapsed) {
    return false;
  }

  if (method === "GET" || method === "HEAD") {
    return false;
  }

  // The SpaceMarvel billing endpoints (checkout/portal/cancel) stay open.
  if (pathname.startsWith("/api/spacemarvel/")) {
    return false;
  }

  return true;
}
