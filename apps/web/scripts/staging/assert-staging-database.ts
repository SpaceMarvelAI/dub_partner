/**
 * Guard that lets scripts/dev/seed.ts run against STAGING (DP-10.6), and only
 * staging. The seed is entirely synthetic (no production rows are read or
 * copied), so no production PII can enter staging through it; this guard is
 * what stops it being pointed at production by mistake.
 *
 * Opt in with all of:
 *   SEED_TARGET=staging
 *   STAGING_SEED_CONFIRM=yes-this-is-not-production
 *   DATABASE_URL host containing "staging" (our RDS id is affiliate-staging)
 * and optionally PROD_DB_HOST=<prod rds host> as a hard deny.
 */
export function isStagingSeed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.SEED_TARGET === "staging";
}

export function assertStagingDatabaseEnv(
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.STAGING_SEED_CONFIRM !== "yes-this-is-not-production") {
    throw new Error(
      "Set STAGING_SEED_CONFIRM=yes-this-is-not-production to seed staging.",
    );
  }
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set.");
  const host = new URL(env.DATABASE_URL).hostname.toLowerCase();
  if (!host.includes("staging")) {
    throw new Error(
      `Refusing: DATABASE_URL host "${host}" does not look like staging.`,
    );
  }
  if (env.PROD_DB_HOST && host === env.PROD_DB_HOST.toLowerCase()) {
    throw new Error("Refusing: DATABASE_URL host is the production database.");
  }
}
