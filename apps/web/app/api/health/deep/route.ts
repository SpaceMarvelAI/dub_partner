import { conn } from "@/lib/planetscale/connection";
import { redisGlobal } from "@/lib/upstash/redis";
import { NextResponse } from "next/server";

// GET /api/health/deep — dependency health for the redirect path.
//
// This is deliberately SEPARATE from /api/health:
//   /api/health      shallow, auth-free, "is the process up" — the ALB target
//                    group check. It must never fail because Redis is slow,
//                    or the ALB will pull a serving instance out of rotation
//                    over a dependency the redirect path can survive.
//   /api/health/deep this route. Never wired to the ALB. Called by humans and
//                    by the synthetic canary's escalation path to answer
//                    "which dependency is broken", not "should we serve".
//
// It is authenticated because it exposes infrastructure state (which backing
// services exist, whether they are reachable, their latency). Auth follows the
// existing internal-route pattern in this codebase — the same
// `Authorization: Bearer $CRON_SECRET` check used by
// apps/web/app/api/ai/sync-embeddings/route.ts and lib/cron/verify-vercel.ts —
// so it needs no new secret and is already set in production.
//
// Fails closed: with CRON_SECRET unset every request is rejected, rather than
// the route silently becoming public.

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Per-dependency budget. The redirect path's own DB lookup is single-digit ms
// through ps-http-sim; 3s is "this is hung", not "this is slow", and keeps the
// whole response under a curl default timeout even if all three hang.
const CHECK_TIMEOUT_MS = 3_000;

type CheckStatus = "ok" | "error" | "not_configured";

type Check = {
  name: string;
  status: CheckStatus;
  latencyMs: number;
  detail?: string;
};

// Connection strings reach these handlers inside driver error messages
// (ps-http-sim and Upstash both echo the URL back). Strip credentials and cap
// the length before anything is returned over the wire.
function redact(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message
    .replace(/\/\/[^/@\s]+@/g, "//***@")
    .replace(/([?&])(token|password|api_key|key)=[^&\s]*/gi, "$1$2=***")
    .slice(0, 200);
}

async function timed(
  name: string,
  configured: boolean,
  probe: () => Promise<unknown>,
): Promise<Check> {
  const startedAt = Date.now();

  if (!configured) {
    return { name, status: "not_configured", latencyMs: 0 };
  }

  try {
    await Promise.race([
      probe(),
      new Promise((_, reject) =>
        setTimeout(
          () => reject(new Error(`timed out after ${CHECK_TIMEOUT_MS}ms`)),
          CHECK_TIMEOUT_MS,
        ),
      ),
    ]);
    return { name, status: "ok", latencyMs: Date.now() - startedAt };
  } catch (error) {
    return {
      name,
      status: "error",
      latencyMs: Date.now() - startedAt,
      detail: redact(error),
    };
  }
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const authHeader = req.headers.get("Authorization");

  if (!secret || authHeader !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const checks = await Promise.all([
    // Database, via the SAME client the redirect path uses: `conn` is the
    // @planetscale/database HTTP client pointed at the ps-http-sim sidecar on
    // the ps-net docker network (see deploy/deploy.sh), which is what
    // getLinkViaEdge() calls from LinkMiddleware. Checking Prisma's TCP
    // connection instead would pass while every redirect 500s, which is the
    // exact failure this endpoint exists to catch.
    timed(
      "database",
      !!(process.env.PLANETSCALE_DATABASE_URL || process.env.DATABASE_URL),
      () => conn.execute("SELECT 1"),
    ),

    // Redis — redisGlobal is the instance backing linkCache and recordClick,
    // i.e. the one on the redirect hot path.
    timed(
      "redis",
      !!(
        process.env.UPSTASH_GLOBAL_REDIS_REST_URL ||
        process.env.UPSTASH_REDIS_REST_URL
      ),
      () => redisGlobal.ping(),
    ),

    // Tinybird — reachability and credential validity only. Any HTTP response
    // proves the network path; 401/403 means the token is wrong, which is a
    // real failure (click events are dropped) even though the socket worked.
    timed(
      "tinybird",
      !!(process.env.TINYBIRD_API_URL && process.env.TINYBIRD_API_KEY),
      async () => {
        const res = await fetch(
          `${process.env.TINYBIRD_API_URL}/v0/pipes?limit=1`,
          {
            headers: { Authorization: `Bearer ${process.env.TINYBIRD_API_KEY}` },
            cache: "no-store",
            signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
          },
        );
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      },
    ),
  ]);

  const failed = checks.filter((c) => c.status === "error");

  // 503 so a plain `curl -f` is enough to script against, and so this can be
  // alarmed on by status code alone. Note that a dependency being down does
  // NOT mean the app should be pulled from the load balancer — that is why
  // the ALB points at /api/health and not here.
  return NextResponse.json(
    {
      ok: failed.length === 0,
      status: failed.length === 0 ? "ok" : "degraded",
      checks: Object.fromEntries(
        checks.map(({ name, ...rest }) => [name, rest]),
      ),
      timestamp: new Date().toISOString(),
    },
    { status: failed.length === 0 ? 200 : 503 },
  );
}
