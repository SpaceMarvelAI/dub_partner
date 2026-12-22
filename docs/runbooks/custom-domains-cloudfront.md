# Runbook: custom domains on CloudFront SaaS Manager (DP-3.6)

Decision and background: `docs/adr/0001-custom-domains-on-aws.md`. One distribution tenant and one CloudFront-managed certificate per customer domain; the existing ALB stays the private origin. Tenant certs live in us-east-1.

## 1. Stand-up order

1. Create the connection group and multi-tenant distribution (dry run first):
   `ORIGIN_DOMAIN=<alb-dns> ./deploy/aws/setup-cloudfront-saas.sh` then `--apply`.
   The script's multi-tenant CLI surface is unverified (see its header); fall back to the console and pass `DISTRIBUTION_ID`.
2. Allow CloudFront to reach the ALB (managed prefix list `com.amazonaws.global.cloudfront.origin-facing` on the ALB security group). Keep the ALB otherwise as is.
3. Attach the IAM policy from `./deploy/aws/setup-cloudfront-saas.sh --print-iam` to the app role (tenant actions plus ACM read). Confirm action names against the IAM reference.
4. Set app env: `CLOUDFRONT_MULTI_TENANT_DISTRIBUTION_ID`, `CLOUDFRONT_CONNECTION_GROUP_ID`, `CLOUDFRONT_ROUTING_ENDPOINT` (from the script output). Build args: `NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET=<routing endpoint>`, and `NEXT_PUBLIC_CUSTOM_DOMAIN_A_RECORD` if you buy Anycast static IPs.
5. Add the certificate-lapse alarms (section 5).
6. Smoke test with one internal domain end to end before touching customers.

## 2. Flag flip

`CUSTOM_DOMAIN_PROVIDER=vercel` (default) to `cloudfront`. Flip only after migration (section 3) is complete, because new domains then get tenants and the cron stops asking Vercel. Redeploy; there is no data migration in the flip itself. Rollback is the reverse flip.

## 3. Per-domain migration (no TLS gap)

Script: `apps/web/scripts/migrate-domains-to-cloudfront.ts`. Never touches DNS.

1. Dry run: `pnpm -F web script migrate-domains-to-cloudfront` lists what would be created.
2. `--apply --batch=25` creates tenants with `ValidationTokenHost: self-hosted` and prints validation-token details per domain. Re-run until nothing is left; it is idempotent (existing tenants are skipped and their details re-printed).
3. Serve the printed validation tokens on each customer domain from our app/ALB (the domain still points at Vercel, so this needs the ALB to answer that path for the host, or a temporary route in app). Wait until each cert is issued.
4. Only then ask the customer to change DNS (section 6), or do it for them if we manage their zone.
5. Verify: `curl -I https://go.customer.com/<known-short-link>` returns the redirect via CloudFront (`x-amz-cf-id` header present).

## 4. Cutover and rollback

- Cutover per domain: customer CNAME moves from Vercel to the routing endpoint. Lower the TTL a day earlier.
- Rollback per domain: customer points DNS back at Vercel. The tenant and cert can stay; they are inert. Keep the Vercel project domain until the domain has been stable for a week.
- Global rollback: `CUSTOM_DOMAIN_PROVIDER=vercel`. Tenants are not deleted automatically.
- Do not delete the Vercel adapter or project domains until every domain is confirmed on CloudFront.

## 5. Certificate-lapse alarms

Managed certs renew only while validation keeps working (DNS still CNAMEd to the endpoint, or the self-hosted token still served). Add:

- Cron alarm: any tenant whose cert is not issued, or is within 30 days of expiry with broken validation. This is the reconciliation cron's new job (ADR seam 5); route it to the existing SNS pager topic from `setup-monitoring.sh`.
- CloudWatch alarm on `DaysToExpiry` style ACM metrics if the tenant certs surface them (unverified: confirm they appear in your account).
- Keep the 14/28/30-day email and delete ladder; only the signal feeding it changes.

## 6. What customers change in DNS

- Subdomain (`go.customer.com`): one CNAME to the routing endpoint (`xxxx.cloudfront.net`). Same target for everyone.
- Remove the old Vercel A or CNAME record for that host.
- Copy shown to customers comes from `NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET` and `NEXT_PUBLIC_CUSTOM_DOMAIN_A_RECORD` (defaults are the Vercel values, so unset changes nothing).

## 7. Apex-domain caveat

CloudFront has no stable A record. Apex domains need ALIAS/ANAME/CNAME-flattening at the customer's DNS provider, or Anycast static IPs ($0.005/IP-hour). Some customers will need to switch providers or use a subdomain. Decide before migrating apex customers; list them first (`slug` with no dots beyond the registrable domain).

## 8. Open limit

Tenants per connection group is not documented by AWS. Confirm with AWS Support before passing about 10,000 tenants; fallback is more connection groups (default quota 100).

## 9. Cost watch items

- About $0.23/domain/month at 5,000 domains (ADR section 4). Per-request pricing dominates because redirects are uncacheable.
- No PriceClass on multi-tenant: cannot restrict to cheap edge regions; check India egress rates.
- Anycast static IPs if offered; WAF if attached.
- Two regions in play: tenant certs in us-east-1, everything else in ap-south-1.
