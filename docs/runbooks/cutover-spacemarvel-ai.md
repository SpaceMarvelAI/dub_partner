# Cutover: partners.spacemarvel.com -> partners.spacemarvel.ai

Plan for moving the live Dub app (apps/web) to the `.ai` hostnames, reusing the
shared ALB `finxi-api-alb` (ap-south-1) and the same pattern as dev
(listener rule 39: `partners-dev.spacemarvel.ai` -> target group `dub-dev-tg`).

**Nothing in this doc has been run.** Every command is for you to run from your
Mac, dry-run first. Do not run `deploy/aws/setup-hostnames.sh` as it stands: it
is being rewritten by another agent and still targets `.com`.

## Ground rules

- The ALB is shared with other apps: **additive changes only** (new rules, new
  target group, new SNI certs). Never edit or delete existing rules (30, 39, ...).
- Free rule priorities: **40, 41, 42**.
- Today: HTTPS:443 rule 30 forwards `partners.spacemarvel.com` to
  `affiliate-app-tg` (port 3000). Its only target, EC2 `affiliate-app`
  (`i-02e512cb62610ab41`), is **stopped**, so `.com` returns 503.
- Wildcard ACM certs for `*.spacemarvel.ai` and `*.spacemarvel.com` exist, so no
  new certificate is needed (confirm in pre-flight that the `.ai` one is attached
  to the 443 listener, as rule 39 already depends on it).
- Dev box `dub-dev` (`i-098e75271054315b7`) is registered in no target group;
  dev routing (rule 39 -> `dub-dev-tg`) is separate and stays untouched.

## 1. Decision: which server runs production

| Option | For | Against |
| --- | --- | --- |
| **A. `affiliate-app` (recommended)** | It is the production target in `deploy/env/production.env` (EIP 13.205.153.233, container `affiliate-app`), already the only target of `affiliate-app-tg`, has the production `/home/ec2-user/.env`. No deploy-script changes. | Currently stopped; starting it incurs cost and means it serves traffic again. |
| B. `dub-dev` | Running now. | It is the dev box. Making it prod removes the dev environment and mixes dev data/secrets with prod. Not recommended. |
| C. New instance | Cleanest. | Needs provisioning, env, SSM, DB access. Overkill for cutover. |

**Recommendation: A**, after starting `affiliate-app` **with explicit sign-off
from you and your teammate** (it is shared infrastructure that may be stopped on
purpose, e.g. to save cost). I have not started it and will not.

## 2. Env var changes (before -> after)

`*_HOSTNAMES` are **not separate env vars**: `ADMIN_HOSTNAMES`,
`PARTNERS_HOSTNAMES`, `API_HOSTNAMES` are derived in
`packages/utils/src/constants/main.ts` from `NEXT_PUBLIC_ADMIN_DOMAIN`,
`NEXT_PUBLIC_PARTNERS_DOMAIN`, `NEXT_PUBLIC_API_DOMAIN` (scheme stripped). So
changing the three `NEXT_PUBLIC_*_DOMAIN` values changes the hostname sets.

`NEXT_PUBLIC_*` are inlined **at build time**, so they need a **rebuild**
(CodeBuild), not just a container restart. Runtime-only vars live in
`/home/ec2-user/.env` on the instance.

| Variable | Where it is set | Before | After | Build or runtime |
| --- | --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_DOMAIN` (-> app hostname, `isAppHostname()`) | `deploy/Dockerfile` ARG default, `deploy/buildspec.yml` | `https://partners.spacemarvel.com` | `https://partners.spacemarvel.ai` | build |
| `NEXT_PUBLIC_PARTNERS_DOMAIN` (-> `PARTNERS_HOSTNAMES`) | same | `https://portal.spacemarvel.com` | `https://portal.spacemarvel.ai` | build |
| `NEXT_PUBLIC_ADMIN_DOMAIN` (-> `ADMIN_HOSTNAMES`) | same | `https://admin.spacemarvel.com` | `https://admin.spacemarvel.ai` | build |
| `NEXT_PUBLIC_API_DOMAIN` (-> `API_HOSTNAMES`) | same | empty | empty (API answers under `/api/*` on the app host) | build |
| `NEXT_PUBLIC_BRAND_DOMAIN` (marketing/docs domain; default `partners.${BRAND_DOMAIN}` hosts and `support@` derive from it) | not set in repo; optional | unset (falls back to `dub.co`) | `spacemarvel.ai` if you want support/email defaults on `.ai` | build |
| `NEXT_PUBLIC_BRAND_APP_URL` (links in emails/unsubscribe) | optional, `.env.example` | unset (-> `https://app.dub.co`, wrong for you) | `https://partners.spacemarvel.ai` | build |
| `NEXT_PUBLIC_BRAND_PARTNERS_URL` (partner emails) | optional | unset (-> `https://partners.dub.co`) | `https://portal.spacemarvel.ai` | build |
| `NEXT_PUBLIC_SHORT_DOMAIN` | optional | unset (`dub.sh`) | leave unless short links move too (out of scope) | build |
| `NEXT_PUBLIC_ASSETS_URL` | optional | unset | leave (see File storage) | build |
| `NEXTAUTH_URL` | runtime `/home/ec2-user/.env` (`.env.example` says "only needed for localhost") | verify on the box; if set, it is a `.com` URL | `https://partners.spacemarvel.ai` (or unset if currently unset) | runtime |
| `NEXTAUTH_SECRET` | runtime | unchanged | unchanged | runtime |
| Cookie domain | `apps/web/lib/auth/options.ts` | host-only (the `.dub.co` domain is Vercel-only) | no change; **all users are signed out once** because the host changes | none |
| `SPACEMARVEL_OIDC_ISSUER`, `_CLIENT_ID`, `_CLIENT_SECRET` | runtime | existing client | same issuer; client_id/secret unchanged **if** you add the new redirect URI to the existing client (section 5) | runtime |
| `LIVE_URL` | `deploy/env/production.env` | `https://partners.spacemarvel.com` | `https://partners.spacemarvel.ai` (post-deploy health check) | deploy script |
| Stripe/webhook/email callback URLs, any `.com` values in `/home/ec2-user/.env` | runtime | grep the box for `spacemarvel.com` | switch to `.ai` | runtime |

Files to change at cutover time (separate commit, not part of this doc):
`deploy/Dockerfile` (3 ARG defaults), `deploy/buildspec.yml` (3 vars),
`deploy/env/production.env` (`LIVE_URL`), `.env.example` comment block.
Verify the ARG/buildspec values are what CodeBuild really uses: the dev target
shares the `affiliate-build` project (see `deploy/env/dev.env`), so a build for
dev must not accidentally bake in prod hostnames (or vice versa); check how
dev's `partners-dev.spacemarvel.ai` values are injected before rebuilding.

## 3. ALB: target group, health check, rules

Existing pattern: rule 39 host-header -> `dub-dev-tg`. Production reuses
`affiliate-app-tg` (port 3000) rather than creating a new group, so the
single-target state is unchanged.

**Health check on `affiliate-app-tg`** (check, change only if different; it is
only used by rule 30 today, but confirm nothing else routes to it):

- Protocol HTTP, port `traffic-port` (3000)
- Path **`/api/health`** (returns `{"ok":true}`; no Host header, no auth, no DB)
- Success codes 200, interval 30s, healthy threshold 2

Variables used below (run in your shell first):

```sh
export AWS_REGION=ap-south-1
ALB_ARN=$(aws elbv2 describe-load-balancers --names finxi-api-alb --query 'LoadBalancers[0].LoadBalancerArn' --output text)
LISTENER_ARN=$(aws elbv2 describe-listeners --load-balancer-arn "$ALB_ARN" --query "Listeners[?Port==\`443\`].ListenerArn|[0]" --output text)
TG_ARN=$(aws elbv2 describe-target-groups --names affiliate-app-tg --query 'TargetGroups[0].TargetGroupArn' --output text)
aws elbv2 describe-target-groups --target-group-arns "$TG_ARN" --query 'TargetGroups[0].[HealthCheckPath,HealthCheckPort,Matcher]'
aws elbv2 describe-rules --listener-arn "$LISTENER_ARN" --query 'Rules[].[Priority,Conditions[0].Values[0],Actions[0].TargetGroupArn]' --output table
```

Create rules (read-only checks above first; priorities 40-42 must be unused).
Add `--generate-cli-skeleton`-free dry run by printing the commands with `echo`
first, then run for real:

```sh
for spec in "40 partners.spacemarvel.ai" "41 portal.spacemarvel.ai" "42 admin.spacemarvel.ai"; do
  set -- $spec
  echo aws elbv2 create-rule --listener-arn "$LISTENER_ARN" --priority "$1" \
    --conditions "Field=host-header,Values=$2" \
    --actions "Type=forward,TargetGroupArn=$TG_ARN"
done
# looks right? drop the `echo` and run it again.
```

Equivalent individual commands:

```sh
aws elbv2 create-rule --listener-arn "$LISTENER_ARN" --priority 40 --conditions Field=host-header,Values=partners.spacemarvel.ai --actions Type=forward,TargetGroupArn="$TG_ARN"
aws elbv2 create-rule --listener-arn "$LISTENER_ARN" --priority 41 --conditions Field=host-header,Values=portal.spacemarvel.ai   --actions Type=forward,TargetGroupArn="$TG_ARN"
aws elbv2 create-rule --listener-arn "$LISTENER_ARN" --priority 42 --conditions Field=host-header,Values=admin.spacemarvel.ai    --actions Type=forward,TargetGroupArn="$TG_ARN"
```

`deploy/aws/setup-hostnames.sh` covers the same ground (ACM cert, listener
cert, Route 53 alias) but it is being rewritten; reference it for DNS/cert
steps once the rewrite lands, and run it **without** `--apply` first. Its
header notes the routing is by Host header, so it did not create per-host rules
originally; the three `create-rule` commands above are the explicit equivalent.
Rule 30 (`.com` -> same target group) can stay as is during the transition.

## 4. DNS

Records live in Route 53 if a `spacemarvel.ai` hosted zone exists, otherwise at
the registrar. Alias/CNAME to the ALB DNS name (get it with
`aws elbv2 describe-load-balancers --names finxi-api-alb --query 'LoadBalancers[0].[DNSName,CanonicalHostedZoneId]'`).

| Name | Type | Target |
| --- | --- | --- |
| `partners.spacemarvel.ai` | A alias (or CNAME) | ALB DNS name |
| `portal.spacemarvel.ai` | A alias (or CNAME) | ALB DNS name |
| `admin.spacemarvel.ai` | A alias (or CNAME) | ALB DNS name |

Lower the TTL (e.g. 60s) a day ahead if any of these names already exist.
Do not touch `partners-dev.spacemarvel.ai`. Leave the `.com` records in place;
the `.com` hosts keep working once the instance runs, and can later redirect.

## 5. SpaceMarvel SSO redirect URI

Per `docs/spacemarvel-sso.md`, the redirect URI must be exactly
`<app origin>/api/auth/callback/spacemarvel`. On the dashboard side, update the
existing client (re-running only updates URIs, never re-prints the secret):

```sh
python manage.py register_dub_affiliate_client \
  --redirect-uri https://partners.spacemarvel.ai/api/auth/callback/spacemarvel \
  --app-name dub_affiliate \
  --post-logout-redirect-uri https://partners.spacemarvel.ai/login
```

Confirm with the dashboard owner whether the command replaces or appends URIs;
if it replaces, include the old `.com` URI too until rollback is no longer
needed. Also check whether the portal and admin hosts need their own callbacks
(sign-in originates on the host the user visits): add
`https://portal.spacemarvel.ai/...` and `https://admin.spacemarvel.ai/...`
the same way if those hosts offer SSO login.

## 6. Ordered pre-flight checklist

1. [ ] Sign-off from you and teammate on running prod on `affiliate-app` and on starting it.
2. [ ] Confirm which AWS account/region (348881530370 / ap-south-1) and that you are not on a profile that touches other stacks.
3. [ ] Read-only: list listener rules; confirm 40, 41, 42 are free and rule 30/39 unchanged.
4. [ ] Read-only: confirm the `*.spacemarvel.ai` ACM cert is `ISSUED` and attached to the 443 listener (`describe-listener-certificates`).
5. [ ] Read-only: health check on `affiliate-app-tg` is `/api/health`, port 3000.
6. [ ] SSH/SSM to `affiliate-app` (after it is started): `/home/ec2-user/.env` exists, DB reachable, disk ok; list `spacemarvel.com` occurrences in it.
7. [ ] Decide `NEXTAUTH_URL` and brand URL values (section 2).
8. [ ] Update the SSO client redirect URIs (section 5) **before** DNS flips.
9. [ ] Commit the hostname changes (Dockerfile, buildspec, production.env) and rebuild/deploy an image: `./deploy/deploy.sh --env production` (dry-read the script first; it runs tests and deploys by immutable tag).
10. [ ] Start `affiliate-app` (if not yet), wait for target `healthy` in `affiliate-app-tg`.
11. [ ] Create rules 40-42 (section 3). Verify with `curl -sS -H 'Host: partners.spacemarvel.ai' https://<ALB-DNS>/api/health -k`.
12. [ ] Create DNS records (section 4).
13. [ ] Run the smoke tests below.
14. [ ] Announce; keep `.com` rule 30 until the old hosts are confirmed unused.

## 7. Smoke-test checklist

- [ ] `curl -I https://partners.spacemarvel.ai/api/health` -> 200 `{"ok":true}`
- [ ] TLS cert valid for all three `.ai` hosts, no warning
- [ ] `https://partners.spacemarvel.ai` loads the workspace dashboard (not the portal)
- [ ] `https://portal.spacemarvel.ai` loads the partner portal; `https://admin.spacemarvel.ai` loads the admin console (or login)
- [ ] "Sign in with SpaceMarvel" round-trips and lands on the `.ai` app with a session
- [ ] Email login/magic link works; link in the email points at the `.ai` host
- [ ] Unsubscribe link and a partner email point at `portal.spacemarvel.ai`, not `dub.co`
- [ ] Image upload works (see File storage)
- [ ] A short link redirect and a click event record still work
- [ ] Target group shows healthy; ALB 5xx metric flat for 15 minutes
- [ ] `./deploy/aws/verify-hostnames.sh` updated for `.ai` (it currently checks `.com`)

## 8. Rollback

All changes are additive, so rollback is removal of what was added:

1. Point DNS back (delete or revert the three `.ai` records to their previous values; low TTL makes this fast).
2. Delete the added rules (only these three; never others):

   ```sh
   RULE_ARNS=$(aws elbv2 describe-rules --listener-arn "$LISTENER_ARN" --query "Rules[?Priority=='40'||Priority=='41'||Priority=='42'].RuleArn" --output text)
   echo $RULE_ARNS   # check: exactly three, all host-header *.spacemarvel.ai
   for r in $RULE_ARNS; do aws elbv2 delete-rule --rule-arn "$r"; done
   ```
3. Revert SSO redirect URIs to the old `.com` value if they were replaced.
4. Redeploy the previous image: `./deploy/deploy.sh --env production --rollback` (lists tags), then `--rollback <tag>`.
5. If you started `affiliate-app` only for this, stop it again (with the same sign-off).

## File storage

Code: `apps/web/lib/storage.ts` (AWS-signature client via `aws4fetch`, works
with S3 or R2) and `packages/utils/src/constants/main.ts` (`R2_URL`).

| Variable | Used for | Notes |
| --- | --- | --- |
| `STORAGE_PUBLIC_BUCKET` | bucket for public images (logos, avatars, program assets); throws `STORAGE_PUBLIC_BUCKET is not set` if missing | |
| `STORAGE_PRIVATE_BUCKET` | private bucket (e.g. fraud/KYC files); throws if missing when used | keep it private |
| `STORAGE_ENDPOINT` | URL base for objects: `${STORAGE_ENDPOINT}/${bucket}/${key}` (path-style) | S3 example: `https://s3.ap-south-1.amazonaws.com` |
| `STORAGE_REGION` | SigV4 signing region, default `auto` (R2). **Must be set for real S3** or signing fails | `ap-south-1` |
| `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | IAM user/role keys | runtime only, never committed |
| `STORAGE_BASE_URL` | public base URL the browser loads images from (`R2_URL`; default `https://dubassets.com`, which is not yours). Uploaded public objects are served at `STORAGE_BASE_URL/<key>` | `https://<public-bucket>.s3.ap-south-1.amazonaws.com` or a CloudFront/CDN domain in front of it |

`process-link.ts` also treats missing `STORAGE_SECRET_ACCESS_KEY` as "no
storage" for link-preview proxying, so set it even on non-prod.

Set them in `/home/ec2-user/.env` on the instance (runtime, no rebuild). The
code comment mentions an existing bucket `spacemarvel-affiliate` (ap-south-1);
confirm whether to reuse it before creating anything. Placeholders below:
`PUB=<public-bucket>`, `PRIV=<private-bucket>`.

Because `STORAGE_BASE_URL` is a plain base, public objects must be readable at
that URL: either a bucket policy for public `GetObject` (below) or, better, a
CloudFront distribution with Origin Access Control, then use the CloudFront
domain as `STORAGE_BASE_URL`.

Dry-run style commands (run from your Mac; the first block is read-only):

```sh
export AWS_REGION=ap-south-1
aws s3api list-buckets --query 'Buckets[].Name'
aws s3api get-bucket-location --bucket "$PUB"
aws s3api get-public-access-block --bucket "$PUB"
aws s3api get-bucket-cors --bucket "$PUB"
```

Creating (print first, run after you check the names):

```sh
echo aws s3api create-bucket --bucket "$PUB"  --region ap-south-1 --create-bucket-configuration LocationConstraint=ap-south-1
echo aws s3api create-bucket --bucket "$PRIV" --region ap-south-1 --create-bucket-configuration LocationConstraint=ap-south-1
echo aws s3api put-public-access-block --bucket "$PRIV" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

CORS on the public bucket (browser uploads via signed URLs and image loads from
the three app origins). Save as `cors.json`:

```json
{ "CORSRules": [ {
  "AllowedOrigins": ["https://partners.spacemarvel.ai","https://portal.spacemarvel.ai","https://admin.spacemarvel.ai"],
  "AllowedMethods": ["GET","PUT","HEAD"],
  "AllowedHeaders": ["*"],
  "ExposeHeaders": ["ETag"],
  "MaxAgeSeconds": 3000 } ] }
```

```sh
echo aws s3api put-bucket-cors --bucket "$PUB" --cors-configuration file://cors.json
```

Public read for `PUB` only (skip if you front it with CloudFront). This needs
`BlockPublicPolicy` off for that bucket, so confirm that is acceptable:

```json
{ "Version": "2012-10-17", "Statement": [ {
  "Sid": "PublicRead", "Effect": "Allow", "Principal": "*",
  "Action": "s3:GetObject", "Resource": "arn:aws:s3:::<public-bucket>/*" } ] }
```

IAM policy for the app's key (least privilege; attach to a dedicated IAM user,
or to the instance role and drop the key vars if you move to role-based creds,
which this code does not currently support: it signs with the key pair):

```json
{ "Version": "2012-10-17", "Statement": [
  { "Effect": "Allow", "Action": ["s3:PutObject","s3:GetObject","s3:DeleteObject"],
    "Resource": ["arn:aws:s3:::<public-bucket>/*","arn:aws:s3:::<private-bucket>/*"] },
  { "Effect": "Allow", "Action": ["s3:ListBucket"],
    "Resource": ["arn:aws:s3:::<public-bucket>","arn:aws:s3:::<private-bucket>"] } ] }
```

```sh
echo aws iam create-user --user-name dub-storage
echo aws iam put-user-policy --user-name dub-storage --policy-name dub-storage-s3 --policy-document file://iam.json
echo aws iam create-access-key --user-name dub-storage   # secret shown once; store it only in the instance .env
```

Then on the instance `.env`:

```sh
STORAGE_REGION=ap-south-1
STORAGE_ENDPOINT=https://s3.ap-south-1.amazonaws.com
STORAGE_PUBLIC_BUCKET=<public-bucket>
STORAGE_PRIVATE_BUCKET=<private-bucket>
STORAGE_BASE_URL=https://<public-bucket>.s3.ap-south-1.amazonaws.com
STORAGE_ACCESS_KEY_ID=<from create-access-key>
STORAGE_SECRET_ACCESS_KEY=<from create-access-key>
```

Restart the container to pick up env (the deploy script does this; or
`docker restart affiliate-app` on the box), then verify with a logo upload and
confirm the image URL begins with `STORAGE_BASE_URL`.
