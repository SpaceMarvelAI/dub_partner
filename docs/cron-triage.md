# Cron triage (DP-2.3)

`apps/web/vercel.json` declares **25** cron schedules (the task brief said 26; the
file actually has 25 — counted below, and the setup script cross-checks the count
at runtime so a future drift is caught).

Nothing on EC2 invokes any of them today: `vercel.json` is only ever read by
Vercel's build pipeline, so all 25 are silently dead. This document decides which
ones are worth scheduling on AWS.

Verdicts:

- **KEEP** — relevant to this deployment, dependencies are available, schedule it.
- **DROP** — hardwired to infrastructure or a business this deployment does not
  have (PlanetScale, Vercel's domain API, Dub's own Stripe treasury). Scheduling
  it would produce a guaranteed hourly/daily error.
- **NEEDS-DECISION** — would work, but only if a feature/credential we have not
  committed to is enabled. Harmless to leave unscheduled until then.

**Totals (before DP-4.2/DP-8.1 added rows 26-27, both KEEP): 16 KEEP · 9 DROP · 0 NEEDS-DECISION.**

**Decision (DP-2.7, 2026-12-17): the four former NEEDS-DECISION crons are DROPPED for now.**
They stay in `NOT_SCHEDULED_PATHS` in `deploy/aws/setup-cron-schedules.sh`, so nothing is
scheduled. Re-open each only when its trigger is met:

| Cron | Turn on when |
|---|---|
| `partner-platforms/website` | an Ahrefs plan is bought and `AHREFS_API_KEY` is set |
| `trial-emails` | free trials are launched and the trial email copy is rebranded and approved |
| `payouts/force-withdrawals` | the payout flow is tested end to end with real money, and a human signs off |
| `sitemaps/queue` | customers use site-visit tracking and we want sitemap crawling |

To turn one on: move its path from `NOT_SCHEDULED_PATHS` to the scheduled list in
`setup-cron-schedules.sh`, re-run with `--apply`, and update its row above.

All route files below are relative to `apps/web/app/(ee)/api/cron/`.

| # | Path | UTC schedule | Verdict | Reason (route file) |
|---|------|--------------|---------|---------------------|
| 1 | `/api/cron/domains/verify` | `0 * * * *` | **DROP** | `domains/verify/route.ts` → `lib/api/domains/get-domain-response.ts` calls `https://api.vercel.com/v9/projects/$VERCEL_PROJECT_ID/domains/...`; there is no Vercel project, so every domain resolves "not found" and the route would start deleting real domains after 30 days. |
| 2 | `/api/cron/email-domains/verify` | `0 * * * *` | **KEEP** | `email-domains/verify/route.ts` polls Resend for sending-domain status; `RESEND_API_KEY` is configured and partner emails depend on it. |
| 3 | `/api/cron/domains/renewal-reminders` | `0 8 * * *` | **DROP** | `domains/renewal-reminders/route.ts` works on `prisma.registeredDomain` — Dub's `.link` domain-reselling product. This deployment does not resell domains, so the table is permanently empty. |
| 4 | `/api/cron/domains/renewal-payments` | `0 8 * * *` | **DROP** | `domains/renewal-payments/route.ts` charges workspaces for `.link` renewals via `lib/stripe/create-payment-intent` and references the hardcoded `DUB_WORKSPACE_ID` / `ACME_WORKSPACE_ID`. Same dead product as #3, plus it moves money. |
| 5 | `/api/cron/streams/send-link-clicked-webhooks` | `* * * * *` | **KEEP** | `streams/send-link-clicked-webhooks/route.ts` drains the Upstash Redis click stream and delivers `link.clicked` webhooks via QStash. Both are configured; without this cron no link webhook ever fires. |
| 6 | `/api/cron/streams/update-click-stats` | `* * * * *` | **KEEP** | `streams/update-click-stats/route.ts` uses `lib/planetscale/connection.ts`, which is the `@planetscale/database` HTTP driver pointed at `DATABASE_URL` — i.e. our ps-http-sim proxy, not PlanetScale SaaS. Click counts on links/domains stop updating without it. |
| 7 | `/api/cron/streams/update-workspace-links-usage` | `* * * * *` | **KEEP** | `streams/update-workspace-links-usage/route.ts` flushes link-creation counters into `Project.linksUsage`. Plan limits read this column; without the cron usage never increments. |
| 8 | `/api/cron/streams/update-partner-stats` | `*/2 * * * *` | **KEEP** | `streams/update-partner-stats/route.ts` rolls up per-partner clicks/leads/sales/earnings. This is the core number the partner portal shows. |
| 9 | `/api/cron/partner-platforms/website` | `* * * * *` | **DROP (deferred)** | `partner-platforms/website/route.ts` → `lib/ahrefs/client.ts` does `assertEnv("AHREFS_API_KEY")`, which throws at request time. Schedule only once an Ahrefs key is provisioned; otherwise it errors 1440×/day. |
| 10 | `/api/cron/partner-program-summary` | `0 13 1 * *` | **KEEP** | `partner-program-summary/route.ts` dispatches one QStash job for last month's program summary email. Pure DB + QStash. |
| 11 | `/api/cron/pending-applications-summary` | `0 9 * * *` | **KEEP** | `pending-applications-summary/route.ts` emails program owners about unreviewed partner applications — directly the product we are running. Prisma + Resend + QStash only. |
| 12 | `/api/cron/trial-emails` | `0 * * * *` | **DROP (deferred)** | `trial-emails/route.ts` → `lib/email/run-trial-email-cron.ts` drives Dub's SaaS workspace-trial funnel. Only useful if this install actually sells workspace plans; harmless but noisy otherwise. |
| 13 | `/api/cron/payouts/aggregate-due-commissions` | `0 * * * *` | **KEEP** | `payouts/aggregate-due-commissions/route.ts` turns pending commissions past the holding period into payouts. No Stripe in the route — Prisma query plus a QStash fan-out to `.../process`. Partners never get paid without it. |
| 14 | `/api/cron/payouts/reconcile-amounts` | `* * * * *` | **KEEP** | `payouts/reconcile-amounts/route.ts` fixes payouts whose `amount` drifted from `SUM(commission.earnings)`. Pure Prisma, guarded by `withRedisLock`. Data-integrity job. |
| 15 | `/api/cron/trigger-withdrawal` | `0 1,13 * * *` | **DROP** | `trigger-withdrawal/route.ts` sweeps Dub's **own** Stripe platform balance to its bank account, keeping a hardcoded `$30,000` reserve and citing a link to Dub's internal Slack. This is Dub corporate treasury, not product behaviour. |
| 16 | `/api/cron/trigger-backup` | `40 0,8,12,20 * * *` | **DROP** | `trigger-backup/route.ts` POSTed to `https://api.planetscale.com/v1/organizations/dub/databases/dub/branches/main/backups` with a hardcoded org, database and service-token id. We are on RDS MySQL — use RDS automated backups/snapshots instead. (In the current working tree this handler has already been stubbed out to return 410 Gone, which matches this verdict.) |
| 17 | `/api/cron/payouts/force-withdrawals` | `0 12 * * *` | **DROP (deferred)** | `payouts/force-withdrawals/route.ts` → `lib/actions/partners/force-withdrawal.ts` → `lib/partners/create-stripe-transfer.ts`. Moves real money to partner Stripe Connect accounts. Enable only after Stripe Connect is verified end-to-end here. |
| 18 | `/api/cron/payouts/reminders/partners` | `0 14 * * *` | **KEEP** | `payouts/reminders/partners/route.ts` emails partners who have pending payouts but no payout method. Email only — no Stripe call in the route. |
| 19 | `/api/cron/payouts/reminders/program-owners` | `0 13 25-31,1-5 * *` | **KEEP** | `payouts/reminders/program-owners/route.ts` emails program owners about pending payouts. Email only. Note the day-of-month range — see the cron-translation note below. |
| 20 | `/api/cron/bounties/queue-sync-social-metrics` | `0 * * * *` | **KEEP** | `bounties/queue-sync-social-metrics/route.ts` fans out social-metric syncs for active bounties via `enqueueBatchJobs`. Self-limiting: no active bounties, no jobs. |
| 21 | `/api/cron/sitemaps/queue` | `0 2 * * *` | **DROP (deferred)** | `sitemaps/queue/route.ts` only queues work for workspaces with `siteVisitTrackingSettings.trackedSitemaps` set. A cheap daily no-op until site-visit tracking is turned on; schedule it when that feature is. |
| 22 | `/api/cron/sync-redis-resources` | `*/5 * * * *` | **KEEP** | `sync-redis-resources/route.ts` rebuilds the Redis sets the click pipeline reads (webhook-enabled workspaces, Google Ads installs). Stale sets mean silently dropped webhooks. |
| 23 | `/api/cron/queue/retry` | `* * * * *` | **KEEP** | `queue/retry/route.ts` → `lib/jobs/outbox.publishPendingJobs()` republishes jobs that failed to reach QStash at dispatch time. This is the safety net for *every* other QStash-backed job; arguably the single most important cron here. |
| 24 | `/api/cron/campaigns/queue-scheduled` | `* * * * *` | **KEEP** | `campaigns/queue-scheduled/route.ts` releases due marketing broadcasts and scheduled transactional workflows. Scheduled campaigns simply never send without it. |
| 25 | `/api/cron/rewards/queue-custom-commissions` | `0 0 * * *` | **KEEP** | `rewards/queue-custom-commissions/route.ts` dispatches `create-custom-commission-job` for rewards due today. Partner-program core; QStash dedup keys make it safe to re-run. |
| 26 | `/api/cron/links/rescan` | `0 * * * *` | **KEEP** | `links/rescan/route.ts` (DP-4.2) re-checks the stalest 1000 links against Safe Browsing and quarantines bad ones (DP-4.3). No-op without `GOOGLE_SAFE_BROWSING_API_KEY`. |
| 27 | `/api/cron/domains/blocklist-check` | `30 6 * * *` | **KEEP** | `domains/blocklist-check/route.ts` (DP-8.1) checks every verified short domain against Safe Browsing and alerts on listing (DP-8.2). No-op without the API key. |

## Notes that affect scheduling

**Cron translation.** `vercel.json` uses standard 5-field UTC cron. EventBridge
Scheduler uses 6 fields (`minutes hours day-of-month month day-of-week year`) and
rejects an expression where day-of-month *and* day-of-week are both `*` — exactly
one must be `?`. `deploy/aws/setup-cron-schedules.sh` performs that rewrite, so
e.g. `* * * * *` becomes `cron(* * * * ? *)` and `0 13 25-31,1-5 * *` becomes
`cron(0 13 25-31,1-5 * ? *)`. None of the kept crons pin a day-of-week, which is
fortunate: EventBridge numbers days 1=SUN..7=SAT while POSIX cron uses 0=SUN..6=SAT,
so any future day-of-week entry must be renumbered by hand.

**`vercel.json` stays the source of truth for the schedule strings.** The setup
script only stores the list of *kept paths*; it reads each `schedule` out of
`vercel.json` with `jq`, fails if a kept path has disappeared, and warns about any
path in `vercel.json` that this document has not classified.

**Auth.** `apps/web/lib/cron/verify-vercel.ts` now requires
`Authorization: Bearer $CRON_SECRET` on every GET in every environment, so the
scheduler must send that header and `CRON_SECRET` must be set in the app's
environment on EC2.

**Not a scheduling problem, but blocking:** `apps/web/lib/cron/verify-qstash.ts`
still begins with `if (process.env.VERCEL !== "1") return;`. Off Vercel that makes
every **POST** cron route — the fan-out workers these GET crons enqueue, e.g.
`/api/cron/payouts/aggregate-due-commissions/process` — accept unsigned requests
from anyone. Scheduling the GET crons turns on traffic through those workers, so
this should be fixed in the same change.

## QStash callback URL audit (DP-2.4)

Audited 2026-12-16 by reading the code only; nothing was run. **No code change was
needed.** The live half (a queued job round-tripping in staging) is still open.

Every `qstash.publishJSON` / `batchJSON` call and every Upstash Workflow trigger in
`apps/web` builds its target as `${APP_DOMAIN_WITH_NGROK}/api/...` (about 30 distinct
cron and worker paths, plus `/api/intercom/webhook/process`,
`/api/webhooks/callback` for both `callback` and `failureCallback` in
`lib/webhook/qstash.ts`, and `/api/workflows/*` in `lib/jobs/send-workflows.ts`).
The one stray hardcode, `scripts/misc/trigger-sync-embeddings.ts`, was already fixed.
The remaining `https://app.dub.co` literals in `app/` are Intercom CTA links, not
QStash targets.

`APP_DOMAIN_WITH_NGROK` (`packages/utils/src/constants/main.ts:81`) resolves to
`NEXT_PUBLIC_APP_DOMAIN`, then `NEXT_PUBLIC_NGROK_URL`, then `http://localhost:8888`
when `NEXT_PUBLIC_VERCEL_ENV` is unset. It does not read `VERCEL_URL`. So the callback
host is correct on EC2 **if and only if**:

1. `NEXT_PUBLIC_VERCEL_ENV` is **not** set (set to `production` it hardcodes
   `https://app.dub.co`, i.e. upstream Dub's app).
2. `NEXT_PUBLIC_APP_DOMAIN` is the public https app URL. It is a `NEXT_PUBLIC_*`
   variable, so Next inlines it **at build time**; setting it only in the runtime
   `.env` is not enough.

If (2) is missed the host silently becomes `http://localhost:8888`: the GET cron
returns 200, QStash accepts the message, and delivery fails. That is the failure this
task exists to catch.

Run on EC2 (staging first): confirm both variables in the image build env, enqueue one
job (for example the `aggregate-due-commissions` dispatcher), then check the QStash
console message log for a 2xx from the public host.
