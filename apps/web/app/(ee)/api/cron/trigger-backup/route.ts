import { withCron } from "@/lib/cron/with-cron";
import { logAndRespond } from "../utils";

export const dynamic = "force-dynamic";

// DISABLED — this route does not back anything up on this deployment.
//
// Upstream Dub runs on PlanetScale, and this route POSTed to the PlanetScale
// API to snapshot organisation "dub", database "dub", branch "main" — all
// three hardcoded to Dub's own account. This fork runs on RDS MySQL reached
// through the ps-http-sim proxy (see deploy/deploy.sh), so the call could
// never have protected this deployment's data: against our credentials it
// 404s, and against none it throws. Either way a green cron run here meant
// nothing, which is worse than no cron at all — it read as "backups exist".
//
// Backups for this deployment are RDS automated backups + point-in-time
// recovery + an AWS Backup plan for long retention, configured by
// deploy/aws/setup-backups.sh. Nothing in the application triggers them; they
// are managed entirely in AWS, which is why this handler is now inert.
//
// Kept as a stub rather than deleted on purpose: the file is referenced by
// apps/web/vercel.json's `crons` array and is tracked upstream, so deleting it
// would break that manifest and guarantee a merge conflict on every upstream
// sync. A stub keeps the churn to this one file. If you move off RDS, restore
// the handler from git history (`git log --follow -- '<this path>'`).
//
// Returns 410 Gone, not 200 and not 500: a scheduler hitting this gets an
// unambiguous "this endpoint is retired" instead of a success it could mistake
// for a completed backup, and an unambiguous non-5xx so it does not page an
// on-call engineer about a route that is intentionally dead.
export const GET = withCron(async () => {
  return logAndRespond(
    "trigger-backup is disabled: this deployment runs on RDS, not PlanetScale. " +
      "Backups are configured by deploy/aws/setup-backups.sh (RDS automated " +
      "backups + PITR + AWS Backup). This endpoint performs no backup.",
    { status: 410, logLevel: "warn" },
  );
});
