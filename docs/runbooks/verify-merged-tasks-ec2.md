# Runbook: verify the merged backlog tasks on the EC2 dev box

Manual checklist for work merged into `feat/backlog-tasks`. Written from the code, not
from a run: every step is untested until you do it. Report PASS/FAIL per section.

## 0. Setup (once)

- App: `http://localhost:8888` (SSH tunnel). Admin console: `http://admin.localhost:8888`.
  Mailhog: `http://localhost:8025`. Dev log: tmux window 0 (login emails print as
  `Login link: ...` because `RESEND_API_KEY` is empty).
- Work in `cd ~/dub_partner_git/apps/web`. Pull the branch first:
  `git fetch origin && git checkout feat/backlog-tasks && git pull`.
- Unit tests: `pnpm vitest run <path>` (the `pnpm test` script runs `prisma:generate` first
  and bails on first failure; use the direct form below).
- DB: MySQL in docker. Find it with `docker ps --format '{{.Names}}\t{{.Image}}'`, then
  open a shell with `docker exec -it <container> mysql -u<user> -p <database>` (user and
  database name are inside `DATABASE_URL` in `.env`; do not echo the password).
  Prisma model names are the table names: `Link`, `Project`, `Domain`, `TakedownAuditLog`, `AbuseReport`.
- Cron auth: every cron GET needs `Authorization: Bearer <value of CRON_SECRET>`
  (`apps/web/lib/cron/verify-vercel.ts`). If `CRON_SECRET` is unset in dev the check is
  skipped. Load it without printing it:
  ```
  CRON_SECRET="$(grep -E '^CRON_SECRET=' .env | cut -d= -f2- | tr -d '"')"
  ```
  then `curl -s -H "Authorization: Bearer $CRON_SECRET" http://localhost:8888/<path>`
  (drop the header if the variable is empty).
- Admin API calls (`/api/admin/*`) need a Dub admin session cookie. Easiest: log in to
  `http://admin.localhost:8888`, open devtools console there, run `fetch(...)`.
- Env vars relevant below: `GOOGLE_SAFE_BROWSING_API_KEY`, `DOMAIN_BLOCKLIST_ALERT_WEBHOOK_URL`,
  `LINK_SAFETY_SUPPORT_EMAIL`, `SMTP_HOST`/`SMTP_PORT` (Mailhog), `UPSTASH_REDIS_REST_URL`.

---

## 1. DP-4.2 async link rescan cron

**Proves:** the hourly cron `GET /api/cron/links/rescan` picks the stalest links
(`lastScannedAt` null or older than 24h, not quarantined/disabled/archived, batch of 1000),
and is a safe no-op without a Safe Browsing key.

1. No-key path (expected on dev):
   `curl -s -H "Authorization: Bearer $CRON_SECRET" http://localhost:8888/api/cron/links/rescan`
   Expect message `Safe Browsing not configured. Skipping...`.
2. Unauthenticated call is refused (only if `CRON_SECRET` is set):
   `curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8888/api/cron/links/rescan` -> `401`.
3. Schedule registered: `grep -n -B1 -A2 "links/rescan" vercel.json` shows `0 * * * *`
   (EventBridge side: `deploy/aws/setup-cron-schedules.sh`, see `docs/cron-triage.md` row 26).

**Cannot verify on dev:** real detection (needs `GOOGLE_SAFE_BROWSING_API_KEY`, and Google's
test URL `http://malware.testing.google.test/testing/malware/` as destination). With a key:
create a link to that URL, `UPDATE Link SET lastScannedAt=NULL WHERE shortLink='<it>';`, run
the cron, expect `quarantined 1` and `Link.quarantinedAt` set.

**Report back:** PASS/FAIL for steps 1-3 + paste the two response bodies.

## 2. DP-4.3 quarantine interstitial, owner email, appeal/reinstate

**Proves:** a quarantined link shows the "Link blocked" page instead of redirecting, owners
get an email, support can reinstate. Exercisable on dev without Safe Browsing by using the
admin quarantine endpoint (action `quarantine` calls the same `quarantineLink`).

1. Unit test: `pnpm vitest run tests/links/quarantine.test.ts` -> 3 passing.
2. Pick a working short link (`<domain>` and `<key>`; dev default domain is the `SHORT_DOMAIN`).
   Confirm it redirects: `curl -sI http://localhost:8888/<key>` (or via its domain host header) -> 3xx.
3. In the admin console devtools (must be a Dub admin with owner role):
   ```
   fetch("/api/admin/links/quarantine",{method:"POST",headers:{"Content-Type":"application/json"},
   body:JSON.stringify({domain:"<domain>",key:"<key>",action:"quarantine"})}).then(r=>r.json())
   ```
   Expect `{success:true}`. A bad key returns 404 `Link not found`.
4. Re-run the curl from step 2: expect the rewritten page (`200`, HTML containing "Link blocked"),
   not a redirect. Open it in a browser too (route `app/[domain]/quarantined/page.tsx`).
5. Mailhog (`:8025`): one email "Your link <shortLink> has been blocked" to each workspace
   owner (role `owner`, non-machine users). Check: reply-to is `LINK_SAFETY_SUPPORT_EMAIL`
   (default `support@dub.co`), body shows the threat `MANUAL` and the destination. Re-quarantining the
   same link must NOT send a second email.
6. DB: `SELECT quarantinedAt, quarantineReason FROM Link WHERE shortLink='<it>';` -> set, `MANUAL`.
7. Reinstate (appeal path): same fetch with `action:"reinstate"`. Re-run curl: redirects again.
   DB: `quarantinedAt` and `quarantineReason` NULL, `lastScannedAt` just now.

**Note:** the link is not in `workspace.users` as owner (e.g. no `projectId`) -> no email, by design.
**Report back:** PASS/FAIL per step 3-7; paste the curl status lines and a Mailhog screenshot/subject line.

## 3. DP-5.5 blocklist seeding

**Proves:** the default blocklists load into Redis (`edgeConfig:<name>`) and are enforced.

- Seeds live in `apps/web/scripts/data/blocklist-seed.json`; script is `apps/web/scripts/seed-edge-config.ts`.
  Docs: `docs/blocklists.md`.
1. Inspect current state: `pnpm script seed-edge-config` (prints each list).
2. Seed (merge only, never removes; rerun-safe):
   `pnpm script seed-edge-config --file ./scripts/data/blocklist-seed.json`
   Re-run step 1: `domains` includes `bit.ly`, `terms` includes `xvideos`, `keys` has the
   `^(login|signin|...)$` regex.
3. Enforcement (cache is 60s): in the app create a link to `https://bit.ly/abc` -> expect a
   blocked-domain error. Create a link with key `login` on the default domain -> expect a reserved/blocked key error.
4. Admin UI: `http://admin.localhost:8888/blocklists` lists the seeded entries; add and delete one `terms` value.
5. Do NOT seed `referrers`, `betaFeatures`, `partnerBetaFeatures` (script comment: writing beta keys flips flags to strict mode).

Needs `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (the local Redis shim is fine on dev).
**Report back:** PASS/FAIL; paste the output of step 1 after seeding (list names and counts only) and the error text from step 3.

## 4. DP-6.4 abuse takedown audit log

**Proves:** every admin takedown action writes a `TakedownAuditLog` row, visible in the admin console.
(Actions: `disable_link`, `disable_workspace`, `dismiss_report`.)

1. Create a report without login: `http://localhost:8888/report-abuse` (form) or
   `curl -s -X POST http://localhost:8888/api/abuse/report -H 'Content-Type: application/json' -d '{"url":"<full short link>","reason":"spam","reporterEmail":"t@example.com"}'` -> `{"success":true}`. Limit is 5/hour per IP.
2. `http://admin.localhost:8888/abuse` -> report listed; the Disable/Dismiss buttons need a written reason.
3. Dismiss one report with reason "test dismiss". Disable a test link (use a throwaway link) with
   reason "test disable" and, separately, with "disable workspace" ticked on a throwaway workspace only.
4. `http://admin.localhost:8888/abuse/log` -> rows with time, actor (user id), action, target id, reason, newest first (limit 200).
   DB cross-check: `SELECT action,targetId,reason FROM TakedownAuditLog ORDER BY createdAt DESC LIMIT 5;`
5. Disabled link no longer redirects (cache expired immediately).

**Report back:** PASS/FAIL; paste the 3-4 log rows (action, targetId, reason).

## 5. DP-7.1 signup rate limits (IP and email domain)

**Proves:** new signups are throttled to 5/hour per IP and 10/hour per email domain (generic providers
like gmail.com are exempt from the domain cap); existing users are unaffected; fails open if Redis is down.
Code: `lib/auth/signup-rate-limit.ts`, wired in `lib/actions/send-otp.ts` (email OTP) and `lib/auth/options.ts` (OAuth).

1. Unit test: `pnpm vitest run tests/misc/signup-rate-limit.test.ts` -> 4 passing.
2. Live (email OTP): on `/register` request a code for 6 brand-new addresses in a row
   (`a1@example.test` ... `a6@example.test`; they must not exist in `User`). Requests 1-5 succeed (code
   prints in dev log / Mailhog); the 6th fails with a rate-limit error. All requests via the tunnel share one IP,
   so the IP cap trips first. Note: `SIGNUP_GATING_ENABLED` must be unset or the emails allowlisted, else you see the closed-signup message.
3. Wait one hour (or clear the `rl:auth:signup:*` keys in Redis) before re-testing the domain cap, which needs
   >5 requests, so on dev it is only testable by unit test. Say so in your report.
4. Existing user login is not throttled (log in with an existing account 6+ times).

**Report back:** PASS/FAIL for 1, 2, 4; paste the error message of request 6.

## 6. DP-7.3 lower link ceiling for new/unverified workspaces

**Proves:** free-plan workspaces younger than 7 days get 100 links/day (sliding window); older or paid workspaces are exempt.
Code: `lib/api/links/new-workspace-link-limit.ts`, called from `POST /api/links`.

1. Unit test: `pnpm vitest run tests/misc/new-workspace-link-limit.test.ts` -> 2 passing.
2. Live: the free plan's own cap (25 links, `linksLimit`) trips first. Raise it for the test workspace:
   `UPDATE Project SET linksLimit=1000, plan='free', createdAt=NOW() WHERE slug='<ws>';`
   Create an API key in Settings > API Keys, then:
   ```
   for i in $(seq 1 101); do curl -s -o /dev/null -w "%{http_code} " -X POST "http://localhost:8888/api/links" \
     -H "Authorization: Bearer $DUB_KEY" -H "Content-Type: application/json" \
     -d "{\"url\":\"https://example.com/$i\"}"; done; echo
   ```
   Expect 100 x `200` then `429` with message "New workspaces can create up to 100 links per day during their first 7 days...".
3. Exemption: `UPDATE Project SET createdAt = NOW() - INTERVAL 10 DAY WHERE slug='<ws>';` -> creation works again past 100
   (the Redis counter persists for 24h but is no longer consulted). Likewise `plan='pro'`.
4. Restore the workspace afterwards (`linksLimit=25`, createdAt as before) and delete the test links.

**Report back:** PASS/FAIL; paste the status-code line and the 429 body.

## 7. DP-8.1 / 8.2 / 8.3 daily short-domain blocklist check, alert, runbook, spare domain

**Proves:** daily cron `GET /api/cron/domains/blocklist-check` (06:30 UTC) sets `Domain.blocklistedAt` on a Safe Browsing
listing, alerts once on the transition (and once when cleared), and the runbook exists.

1. No-key path: `curl -s -H "Authorization: Bearer $CRON_SECRET" http://localhost:8888/api/cron/domains/blocklist-check`
   -> `Safe Browsing not configured. Skipping...`.
2. Runbook present and coherent: read `docs/runbooks/blocklisted-domain.md` (detection, response < 1h, customer comms, spare domain).
   Check the curl paths and env var names in it match this checklist.
3. Alert plumbing (can be partly faked): set `DOMAIN_BLOCKLIST_ALERT_WEBHOOK_URL` to a Slack-compatible test webhook only if you have one.
4. Spare domain (DP-8.3) is config + runbook only; nothing was purchased. Verify the checklist lines exist (registrar differs,
   cert issued in advance, test link, monthly check). Mark "no domain purchased yet" in your report.

**Cannot verify on dev:** the listing detection, the `blocklistedAt` transition and the alert (need `GOOGLE_SAFE_BROWSING_API_KEY`
and a flagged domain such as `testsafebrowsing.appspot.com`; the check uses `https://<slug>/` and only domains with
`verified=true, archived=false`). Real spare domain needs DNS.
**Report back:** PASS/FAIL steps 1-2; paste response body; list what is missing for 3-4.

## 8. DP-9.1 to 9.4 plan tiers, schema defaults, gating, quota UX

**9.1 tier table.** Source of truth: `PLANS` in `packages/utils/src/constants/pricing/pricing-plans.tsx`; mirror in `docs/plans.md`.
Check Free 25 links / 1,000 clicks / 3 domains / 1 seat; Pro 1,000 / 50,000 / 10 / 3; Business 10,000 / 250,000 / 100 / 10 / 500 partners;
Advanced 50,000 / 1M / 250 / 20; Enterprise 500,000 / 5M / 250 / 30. Quick cross-check:
`grep -n -A14 'name: "Free"' ../../packages/utils/src/constants/pricing/pricing-plans.tsx`.
**9.2 schema defaults reverted to Free.** `prisma/schema/workspace.prisma`: `plan "free"`, `usageLimit 1000`, `linksLimit 25`, `domainsLimit 3`,
`usersLimit 1`, `payoutsLimit 0`, etc. Create a new workspace in the UI, then
`SELECT plan,usageLimit,linksLimit,domainsLimit,usersLimit FROM Project ORDER BY createdAt DESC LIMIT 1;` -> `free,1000,25,3,1`.
Existing workspaces keep old values (a `db push` does not rewrite rows): list them with `SELECT slug,plan,linksLimit FROM Project;`
and fix any still on enterprise values by hand if unintended.
**9.3 plan gating / boundaries.** `pnpm vitest run tests/plans/quota-boundaries.test.ts tests/plans/resource-quota-boundaries.test.ts`
(limit-1 passes, limit and limit+1 block; enterprise links never blocked; clicks block only once over). Live: on a free workspace add a 4th custom
domain or a 2nd user -> upgrade prompt/limit error.
**9.4 quota-exceeded UX.** Sidebar usage (`ui/layout/sidebar/sidebar-usage.tsx`) warns at >= 90% of clicks, payouts, partners or links.
`UPDATE Project SET linksUsage=23 WHERE slug='<ws>';` (free, limit 25 = 92%) and reload the dashboard: the links bar shows the warning state.
Set `linksUsage=25` and create a link: error text is the exceeded-limit message (`lib/exceeded-limit-error.ts`), HTTP 403. Restore `linksUsage` afterwards
(the `update-workspace-links-usage` cron recalculates it too).

**Note:** workspaces on a paid plan also get plan from the SpaceMarvel dashboard billing sync (`subscription_workspace_id`), so a manual
`plan` edit can be overwritten on next sign-in.
**Report back:** PASS/FAIL for 9.1-9.4 each; paste the SELECT row from 9.2 and the 9.4 error message.

## 9. DP-11.4 request logging: CloudWatch vs Axiom switch

**Proves:** logs go to stdout (CloudWatch via the `awslogs` Docker driver in `deploy/deploy.sh`) by default; setting `AXIOM_DATASET` and
`AXIOM_TOKEN` switches the app logger to Axiom with no code change (`lib/axiom/server.ts`: `isAxiomEnabled`). Doc: `docs/logging.md`.

1. Dev default (Axiom unset): `grep -E '^(AXIOM_DATASET|AXIOM_TOKEN)=' .env | sed 's/=.*/=<set>/'` prints nothing; hit any API route
   (`curl -s localhost:8888/api/links?workspaceId=x`) and see a structured request line in tmux window 0.
2. Deploy driver: `grep -n "awslogs" ../../deploy/deploy.sh` shows the log driver, group `/dub/<CONTAINER_NAME>`.
3. Axiom-on state: only by setting both vars; skip unless you have a token.

**Cannot verify on dev:** CloudWatch delivery (the dev box runs `next dev` in tmux, not the Docker container) and Axiom ingest.
On the deployed box: `aws logs describe-log-groups --log-group-name-prefix /dub/` then a Logs Insights query from `docs/logging.md`
(run by someone with AWS access; I did not run AWS here).
**Report back:** PASS/FAIL step 1-2; for the deployed box, the log group name or the AccessDeniedException text.

## 10. DP-15.3 email rebrand: preview templates

**Proves:** templates use `BRAND_NAME` / brand URLs (`packages/utils/src/constants/brand.ts`, env `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_BRAND_DOMAIN`,
`NEXT_PUBLIC_BRAND_APP_URL`, `NEXT_PUBLIC_BRAND_PARTNERS_URL`, `NEXT_PUBLIC_SUPPORT_EMAIL`, `EMAIL_FROM_*`) instead of hardcoded "Dub" / dub.co.

1. Set a recognisable brand for the preview server (NEXT_PUBLIC_* values are inlined at start):
   `cd ~/dub_partner_git/packages/email && NEXT_PUBLIC_BRAND_NAME=Acme NEXT_PUBLIC_BRAND_DOMAIN=acme.test pnpm dev`
   -> react-email preview on port 3333 (script: `email dev --dir ./src/templates -p 3333`). Tunnel it:
   `ssh -L 3333:localhost:3333 <ec2>` and open `http://localhost:3333`.
2. Open: `login-link`, `verify-email`, `welcome-email`, `link-quarantined`, `links-limit`, `clicks-exceeded`, `partner-application-approved`.
   Most templates have inline default props, so they render without PreviewProps.
3. Look for: "Acme" in the preview line and body (not "Dub"); footer address/links/unsubscribe on the brand domain; logo from
   `ASSETS_BASE_URL` (`NEXT_PUBLIC_ASSETS_URL`, default `https://assets.dub.co`: still upstream unless you host your own); no `dub.co` links.
4. Known leftovers: these 16 templates still contain a literal `dub.co` or `Dub` and should be eyeballed or fixed:
   `connect-payout-reminder connect-platforms-reminder connected-payout-method connected-paypal-account domain-transferred failed-payment
   feedback-email link-quarantined links-import-errors new-commission-alert-partner new-referral-signup new-sale-alert-program-owner
   notify-partner-reapply partner-program-summary partner-reactivated welcome-email-partner`. List them yourself with
   `grep -ln "dub\.co\|Dub\b" ../../packages/email/src/templates/*.tsx` (may include legitimate "Dub Partners" product wording).
5. Real send check: trigger a login email (`Login link:` in the log) and view it in Mailhog; sender is `SMTP_FROM`, not the brand From.

**Report back:** PASS/FAIL; screenshots of 2 templates and the grep output.

## 11. DP-2.4 QStash fan-out callback URLs resolve to the public app URL

**Proves:** jobs are published with target `${APP_DOMAIN_WITH_NGROK}/api/...` (`packages/utils/src/constants/main.ts`), which on EC2
must equal the public https app URL. Audit: `docs/cron-triage.md` "QStash callback URL audit". The code review was done; only the env check is live.

1. `NEXT_PUBLIC_VERCEL_ENV` must be unset (if `production` the host becomes `https://app.<BRAND_DOMAIN>`, i.e. upstream):
   `grep -E '^NEXT_PUBLIC_(VERCEL_ENV|APP_DOMAIN|NGROK_URL)=' .env` (values are URLs, not secrets).
2. `NEXT_PUBLIC_APP_DOMAIN` is the public https URL. It is inlined at BUILD time: confirm it is in the Docker build env / `deploy/buildspec.yml`,
   not just the runtime `.env`. On dev with unset value the host is `http://localhost:8888` and QStash cannot call back.
3. Round trip: enqueue one job (e.g. `curl -s -H "Authorization: Bearer $CRON_SECRET" http://localhost:8888/api/cron/payouts/aggregate-due-commissions`)
   and open the QStash console message log: destination host is the public app URL with a 2xx delivery.
4. `grep -rn "app.dub.co" lib/ scripts/ | grep -i qstash` -> nothing.

**Cannot verify on dev:** step 3 (a QStash cloud account and a publicly reachable app; QStash cannot reach `localhost:8888`). Do it on staging.
**Report back:** PASS/FAIL 1, 2, 4; paste env var names and URL hosts only, plus the QStash console destination host.

## 12. DP-16.3 upstream merge cadence doc

**Proves:** `docs/upstream.md` section "Merge cadence and per-file disposition" exists, and the only open item is the owner name.
1. `grep -n "TODO(owner)\|TODO(backup)" docs/upstream.md` -> the schedule table (monthly fetch/review, cherry-pick within 5 working days,
   advisory review within 2 working days).
2. The doc's rule: never `git merge upstream/main` (upstream deleted the partner platform in commit `751c363fa0`).
3. Your action: fill the owner and backup names, then mark the status line "Approved".
**Report back:** DONE once owner/backup names are in the file, otherwise "owner TODO still open".

## 13. DP-17.2 data residency: unverified regions and how to confirm

**Proves:** `docs/data-residency.md` section 7 lists each service's env var and the expected region; "Prod region found" is still `TODO(verify)`
for all of: RDS, S3, Tinybird, Upstash Redis, QStash, Upstash Vector, SMTP relay, Resend, Axiom, Stripe. Dev-confirmed only: Tinybird `us-east`, QStash `us-east-1`.

Run on the app host (dev box AND the production host; prod is the one that counts). Print only the host, never the value:
```
for v in DATABASE_URL STORAGE_REGION STORAGE_ENDPOINT TINYBIRD_API_URL UPSTASH_REDIS_REST_URL QSTASH_URL UPSTASH_VECTOR_REST_URL SMTP_HOST; do
  val="$(grep -E "^$v=" .env | cut -d= -f2- | tr -d '"')"
  echo "$v -> $(echo "$val" | sed -E 's#(.*://)?([^/:@]*(:[^@]*)?@)?([^/:?]+).*#\4#')"
done
for v in RESEND_API_KEY AXIOM_TOKEN AXIOM_DATASET; do grep -qE "^$v=.+" .env && echo "$v: SET" || echo "$v: unset"; done
```
Expected: RDS host `*.ap-south-1.rds.amazonaws.com`; `STORAGE_REGION=ap-south-1`; Tinybird `api.us-east.aws.tinybird.co`; QStash
`qstash-us-east-1.upstash.io`; Resend and Axiom unset. Upstash hosts do not name the region: read it from the Upstash console.
For `DATABASE_URL` the sed prints the host only (password is dropped by the pattern; still do not paste the raw value).

**Cannot verify from here:** Upstash Redis/Vector region (console only), SMTP relay's hosting country, DPAs with each vendor (`TODO(owner)`), Stripe.
**Report back:** paste the printed host lines (hosts only) and fill the "Prod region found" column in section 7.

---

## Summary

| ID | How | Expected | Needs external service? |
|---|---|---|---|
| DP-4.2 | `curl` cron `/api/cron/links/rescan` | no-key: "Safe Browsing not configured. Skipping..."; 401 without auth | Safe Browsing key for real detection (cannot verify on dev) |
| DP-4.3 | `tests/links/quarantine.test.ts`; admin quarantine/reinstate API; curl + Mailhog | interstitial "Link blocked", one owner email, reinstate restores redirect | No (uses admin API); real trigger needs Safe Browsing |
| DP-5.5 | `pnpm script seed-edge-config --file ./scripts/data/blocklist-seed.json`; admin /blocklists | lists populated, bit.ly and `login` key blocked | Redis (local shim OK) |
| DP-6.4 | `/report-abuse`, admin /abuse, /abuse/log, SQL | one `TakedownAuditLog` row per action | No |
| DP-7.1 | `tests/misc/signup-rate-limit.test.ts`; 6 OTP requests | 6th blocked; domain cap unit-test only | Redis (shim OK) |
| DP-7.3 | `tests/misc/new-workspace-link-limit.test.ts`; 101 API creates after raising `linksLimit` | 100 ok then 429; exempt when older/paid | Redis (shim OK) |
| DP-8.1/8.2/8.3 | `curl` `/api/cron/domains/blocklist-check`; read runbook | no-key skip message; runbook coherent | Safe Browsing key, alert webhook, real spare domain (cannot verify on dev) |
| DP-9.1-9.4 | tests/plans/*; SQL on new workspace; set `linksUsage` | Free defaults 25/1000/3/1; warning at 90%; 403 at limit | No |
| DP-11.4 | grep `awslogs`, stdout lines; AWS CLI on deployed box | stdout structured logs; Axiom only if vars set | CloudWatch / Axiom (cannot verify on dev) |
| DP-15.3 | `pnpm dev` in packages/email (port 3333) | brand name and domain everywhere; 16 templates still literal | No (assets host is upstream unless `NEXT_PUBLIC_ASSETS_URL` set) |
| DP-2.4 | grep env; enqueue job; QStash console | public https host, 2xx | QStash + public URL (cannot verify on dev) |
| DP-16.3 | `grep TODO(owner) docs/upstream.md` | only owner/backup names missing | No |
| DP-17.2 | print env hosts on app host; console for Upstash | ap-south-1 for RDS/S3; US for Tinybird/QStash | Upstash console, vendor DPAs |
