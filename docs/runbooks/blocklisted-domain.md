# Runbook: a short domain is blocklisted (DP-8.1 / 8.2 / 8.3)

## Detection
- Daily cron `/api/cron/domains/blocklist-check` (06:30 UTC) checks every verified
  short domain against Google Safe Browsing. `Domain.blocklistedAt` is set while
  listed. Only Safe Browsing is checked automatically (see `ponytail:` in the route).
- Alert: a message to `DOMAIN_BLOCKLIST_ALERT_WEBHOOK_URL` (Slack-compatible) and a
  `console.error` line, sent once on the clean -> listed transition, and again when
  it clears. Set the webhook env var on the EC2 app; without it, only logs.
- Manual spot checks: https://transparencyreport.google.com/safe-browsing/search,
  https://www.spamhaus.org/domain-lookup/, https://urlscan.io/.

## Response (target: acknowledge < 1h)
1. **Confirm** the listing on the Safe Browsing transparency report; note the threat type.
2. **Find the cause**: links on that domain whose destinations are malicious.
   `SELECT shortLink, url, projectId FROM Link WHERE domain = '<domain>' AND quarantinedAt IS NOT NULL`
   and also scan recent links. Quarantine offenders via
   `POST /api/admin/links/quarantine {domain,key,action:"quarantine"}`; ban the
   workspace if abusive (`/api/admin/ban`).
3. **Request delisting** once the offending links are removed: Google Search Console
   (add the domain as a property, Security issues > Request review) or
   https://safebrowsing.google.com/safebrowsing/report_error/. Review typically takes
   hours to a few days. Keep the Search Console property verified in advance.
4. **Cutover (if listing is not cleared within ~4h or the domain is a customer's primary)**:
   follow the spare domain steps below; customers on their own custom domain are
   only affected for that domain, so help them delist instead.
5. **Customer comms** (status page / email to affected workspaces):
   > Some short links on `<domain>` are temporarily shown a browser warning because
   > the domain was flagged by Google Safe Browsing following abusive content from
   > another account. We have removed the content, requested a review, and expect
   > resolution within 24-72 hours. [If cutover: new links use `<spare>`; existing
   > links keep working there / redirect from `<domain>` once it clears.]
6. **After clearing**: confirm the next daily check reports clean; post-mortem on how
   the abusive link passed creation (DP-4.1) and the rescan (DP-4.2).

## Spare short domain (DP-8.3: config + runbook only, no purchasing)
Decision (default, change if you disagree): keep ONE spare domain, registered at a
different registrar from the primary, on a different TLD, with a clean history.
Purchasing is a human action and has not been done.

Config the app already supports: add the spare as a normal `Domain` row in the
platform workspace (Settings > Domains), verify DNS to the ALB the same way as the
primary (see `docs/adr/0001-custom-domains-on-aws.md`), and issue its certificate in
advance. "Warm" means: DNS verified, certificate issued, a test link created and
clicked successfully, and included in the daily blocklist check.

Monthly check: open the spare's test link, confirm cert expiry > 30 days and
`blocklistedAt IS NULL`.

Cutover: make the spare the workspace default domain (`primary`) so new links use it;
re-create or bulk-move (`POST /api/links/bulk` with the new domain) any links that
must be reachable while the old domain is listed.

## Env vars
`GOOGLE_SAFE_BROWSING_API_KEY` (required for any of this to run),
`DOMAIN_BLOCKLIST_ALERT_WEBHOOK_URL`, `LINK_SAFETY_SUPPORT_EMAIL` (appeal address in
owner emails; default support@dub.co).
