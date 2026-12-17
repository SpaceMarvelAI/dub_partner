# ADR 0001 — Serving customer custom domains on AWS

- **Status:** Accepted (Option C, CloudFront SaaS Manager) on 2026-12-17. Sign-off: product owner. Open item before passing ~10,000 tenants: confirm the tenants-per-connection-group limit with AWS (see section 7.4).
- **Date:** 2026-12-14
- **Backlog:** DP-3.1 (research spike), DP-3.2 (architecture decision)
- **Deciders:** platform / infra
- **Supersedes:** nothing. This is the first ADR in this repo.
- **Scope:** how a customer-owned domain (`go.theircompany.com`) gets TLS and serves short links on AWS. Not an implementation plan.

All quotas and prices below were checked against live AWS/Let's Encrypt sources on **2026-12-14**. Every one of them is subject to change; the "Revisit triggers" section says which ones to re-check and when. Region throughout is **ap-south-1 (Mumbai)**, which is where the account and the EC2/ALB stack live.

---

## 1. Context

Today every custom-domain operation is a call to the Vercel Domains API. There is no AWS path at all:

| File | What it does via Vercel |
| --- | --- |
| `apps/web/lib/api/domains/add-domain-vercel.ts` | `POST /v10/projects/{id}/domains` — attach domain to the Vercel project |
| `apps/web/lib/api/domains/remove-domain-vercel.ts` | `DELETE /v9/projects/{id}/domains/{d}` and `DELETE /v6/domains/{d}` |
| `apps/web/lib/api/domains/get-config-response.ts` | `GET /v6/domains/{d}/config` — `misconfigured` + `conflicts` |
| `apps/web/lib/api/domains/get-domain-response.ts` | `GET .../domains/{d}` — `verified`, `verification[]` |
| `apps/web/lib/api/domains/verify-domain.ts` | `POST .../domains/{d}/verify` (+ `verifyDomainWithRetry`) |
| `apps/web/lib/api/domains/configure-vercel-nameservers.ts` | `PATCH /v3/domains/{d}` with `zone: true` |
| `apps/web/app/(ee)/api/cron/domains/verify/route.ts` | hourly reconciliation loop over 30 domains, flips `domain.verified`, emails at 14/28 days, deletes at 30 |
| `apps/web/lib/domain-connect/constants.ts` | `DUB_CUSTOM_DOMAIN_A_RECORD = "76.76.21.21"` (Vercel's anycast IP) |
| `packages/email/src/templates/domain-dns-instructions.tsx` | the same IP, hardcoded in the customer-facing email |

Vercel is doing three separable jobs for us: (a) **domain registration** — claiming the hostname against a serving fleet; (b) **TLS provisioning and renewal**; (c) **edge termination and routing** to our origin. Any AWS replacement must do all three, and must keep the customer's side of the contract to roughly one DNS record.

The constraint that motivated this spike is real: **an ALB cannot hold many SNI certificates.** The rest of this document establishes exactly how many, what the alternatives cost, and where each one stops scaling.

### Workload shape (used for every cost figure below)

A short-link hit is a tiny, **uncacheable** dynamic response. We model:

- one redirect = one HTTPS request, ~2 KB response on the wire, ~0.8 KB request to origin;
- link clicks mostly arrive on fresh TLS connections (no keep-alive reuse worth counting);
- **100,000 redirects per customer domain per month.**

| Scale | Domains | Requests/month | Avg req/s | Egress/month |
| --- | --- | --- | --- | --- |
| Small | 50 | 5 M | 1.9 | 10 GB |
| Medium | 500 | 50 M | 19 | 100 GB |
| Large | 5,000 | 500 M | 190 | 1,000 GB |

Traffic cost is broadly similar across options; the thing that actually differs by architecture is the **cost that scales with domain count**. Both are shown.

---

## 2. The binding constraint, confirmed

### 2.1 ALB certificates — the headline number

> **Certificates per Application Load Balancer (excluding default certificates): 25 — Adjustable: Yes** (Service Quotas code `L-9365A611`)
> — [ALB quotas](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-limits.html), confirmed identically in the [AWS General Reference](https://docs.aws.amazon.com/general/latest/gr/elb.html)

Three things matter here and the commonly-cited "25 per listener" gets two of them wrong:

1. **It is per load balancer, not per listener.** Both AWS pages say "per Application Load Balancer". Adding a second HTTPS listener does **not** buy you another 25 certs. (The older wording in the ELB docs said "per listener"; the current wording does not. Treat anything you read that says "per listener" as stale.)
2. **The 25 excludes the default certificate**, so the usable figure is 25 SNI certs + 1 default per ALB.
3. **It is adjustable — but AWS does not publish a maximum.** The Service Quotas entry is increase-eligible, and that is all the documentation commits to. We found **no** AWS source, and no credible third-party report, stating an achievable ceiling. Plan on a modest multiple (low hundreds at best), not an order of magnitude, and **open a support case to get a written number before committing to any ALB-based design.** For comparison, Alibaba Cloud documents an explicit max of 300 per ALB instance; AWS documents nothing equivalent. Do not assume parity.

Related ALB quotas: **50 ALBs per Region** (adjustable, `L-53DA6B97`), **50 listeners per ALB** (adjustable), **100 rules per ALB excluding defaults** (adjustable, `L-7EED9B64`), **5 condition values per rule**, **6 condition wildcards per rule** — the last two are **not adjustable**, which caps host-header-based routing packing.

**What it means at scale, at the default quota:** `ceil(N / 25)` load balancers. 50 domains → 2 ALBs. 500 → 20. 5,000 → 200, which also blows through the 50-ALB-per-Region default and needs a second quota increase.

### 2.2 ACM

- **2,500 ACM certificates per region.** Expired and revoked certs still count. Increase requires a support case, not self-service Service Quotas. ([ACM quotas](https://docs.aws.amazon.com/acm/latest/userguide/acm-limits.html))
- **5,000 certificates per year (rolling 365 days)** — i.e. 2× the standing quota.
- **10 domain names (SANs) per ACM certificate by default; up to 100 on request.** This is the SAN-packing lever for Option B.
- **DNS validation:** ACM gives a CNAME per FQDN (`_<hash>.domain. → _<hash>.acm-validations.aws.`). The customer adds it. ACM polls; status can show `Pending validation` for up to ~30 minutes after the record lands. **If ACM cannot validate within 72 hours of issuing the token the certificate goes to `Validation timed out` and you must request a fresh certificate.** ([DNS validation](https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html))
- **The validation CNAME must stay in DNS forever.** ACM auto-renews "as long as the certificate is in use and your CNAME record remains in place". Deleting the CNAME is the documented way to *stop* auto-renewal. This is the single most important operational fact in this document: **certificate renewal for a customer domain depends on a DNS record the customer controls and can delete at any time, for any reason, without telling us.**
- **Renewal eligibility:** a cert is only auto-renewed if it is associated with an integrated AWS service (ELB, CloudFront, …) or has been exported. Imported certs are never auto-renewed. ([Managed renewal](https://docs.aws.amazon.com/acm/latest/userguide/managed-renewal.html))
- **Price: $0** for public certificates used with ACM-integrated services. ([ACM pricing](https://aws.amazon.com/certificate-manager/pricing/))

**Failure modes when the customer's DNS changes or lapses:**

| Event | Consequence |
| --- | --- |
| Customer never adds the validation CNAME | Cert stuck `Pending validation`, times out at 72 h, must be re-requested with a new token |
| Customer removes the validation CNAME after issuance | Cert keeps serving until expiry; **renewal fails**; cert dies silently ~13 months later unless we alarm on it |
| Customer repoints the A/CNAME away from us | Serving stops immediately; TLS/renewal unaffected if the validation CNAME remains |
| Customer moves DNS providers | Both records usually lost at once — worst case; we find out at renewal, up to a year later |

Any design we pick must **continuously re-check the validation record**, not just the serving record. The current cron only checks serving config via Vercel's `misconfigured` flag. That is a gap we inherit.

### 2.3 ACM's new ACME support — relevant, but not the way it first looks

AWS shipped [ACME protocol support in ACM](https://aws.amazon.com/blogs/aws/automate-public-tls-certificate-issuance-with-acme-support-in-aws-certificate-manager/) on **2026-07-06** (blog dates the GA to 2026-06-30). It is genuinely new and worth knowing about, with two attractive properties:

- ACME-issued certs **do not count** against the 2,500/region quota, and can carry **up to 100 domain names** (fixed, not increasable).
- Certs are free; only API calls are metered — **first 30,000 ACME API calls/month free, then $0.50 per 10,000**.

But two properties kill it as a drop-in:

- **ACME certificates cannot be bound to ELB, CloudFront or API Gateway**, because the private key is generated client-side and AWS never holds it. ([Issuing certificates through ACME](https://docs.aws.amazon.com/acm/latest/userguide/acm-acme-issuance.html)) So it is useless for Options A, B and C — it is only an alternative **CA** for Option D.
- Authorization is `PRE_APPROVED`: there are no live challenges. A PKI admin must pre-register each domain with `CreateAcmeDomainValidation`, **which still requires a CNAME in the customer's DNS**, per domain, per endpoint. Quotas: **1,500 domain validations per ACME endpoint, 50 endpoints per account** → a hard ceiling of **75,000 validated domains**, and real sharding work to get there.

Net: ACM-ACME is a way to run a self-managed proxy without Let's Encrypt rate limits, at the cost of losing on-demand issuance. Noted, not chosen.

### 2.4 CloudFront

- **Alternate domain names (CNAMEs) per distribution: 100** (adjustable). **One certificate per distribution** (hard). **500 distributions per account** (adjustable). ([CloudFront quotas](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html), [cert quotas](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-and-https-limits.html))
- **No quota at all on SNI-served certificates** — the 2-cert limit applies only to the legacy dedicated-IP mode ($600/month/cert, irrelevant to us).
- **Multi-tenant distributions (CloudFront SaaS Manager)**, which is the purpose-built answer and the thing this spike was most useful for finding:
  - **1,000,000 distribution tenants per account** (adjustable)
  - **500 multi-tenant distributions per account** (adjustable)
  - **100 aliases per distribution tenant** (adjustable)
  - **100 connection groups per account** (adjustable); **no documented limit on tenants per connection group**
  - **250,000 requests/second and 150 Gbps per distribution** (adjustable)
- **Per-tenant TLS is managed by CloudFront**: `ManagedCertificateRequest` gets an **HTTP-validated** ACM certificate on our behalf, one per tenant, auto-renewed by CloudFront with no action from us. The private key is non-exportable and CloudFront-only. ([Managed certificates for tenants](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/managed-cloudfront-certificates.html))
  - `ValidationTokenHost: cloudfront` — CloudFront serves the `/.well-known/pki-validation/...` token itself once DNS points at it. For a brand-new `go.customer.com` this means **the customer's only action is one CNAME**.
  - `ValidationTokenHost: self-hosted` — we serve the token (file or 301 to `validation.us-east-1.acm-validations.aws`) so the cert is issued *before* DNS cuts over. This is the zero-downtime migration path for domains already live on Vercel.
  - Constraint: **one pending certificate request per tenant** at a time.
- **All tenants in a connection group share a single CloudFront routing endpoint** (`d111111abcdef8.cloudfront.net`). That is a direct structural replacement for `cname.vercel-dns.com`: one CNAME target, same for every customer, forever.
- **Apex domains** need an ALIAS/ANAME record (Route 53 or a provider that supports it), because there is no static A-record IP by default. Anycast static IPs exist at **$0.005 per IPv4 anycast IP-hour** (a list is a fixed set of IPs; confirm the count before budgeting — at 21 IPs that is ~$76.65/month). Today we hand customers Vercel's `76.76.21.21` A record for apex; that specific affordance does not survive the move without Anycast IPs.

### 2.5 Let's Encrypt (for Option D)

From [letsencrypt.org/docs/rate-limits](https://letsencrypt.org/docs/rate-limits/), page last updated **2026-08-05**:

| Limit | Value | Window | Override? |
| --- | --- | --- | --- |
| New orders per account | 300 | 3 h rolling (refill 1 / 36 s) | Yes |
| Certificates per registered domain | 50 | 7 days (refill 1 / 202 min) | Yes |
| Duplicate certificates (identical name set) | 5 | 7 days (refill 1 / 34 h) | No |
| Names per certificate | 100 | — | — |
| Authorization failures per identifier per account | 5 | 1 h (refill 1 / 12 min) | **No** |
| Consecutive authorization failures per identifier | 1,152 | refill 1/day, resets on success | **No** |
| New accounts per IP | 10 | 3 h | No |

**Renewal exemptions matter enormously here.** ARI-based renewals are **exempt from all rate limits**. Non-ARI renewals of an identical name set are exempt from the new-orders and per-registered-domain limits.

Read against 5,000 customer domains:

- **Steady-state renewal is a non-issue.** With ARI, renewals do not consume budget at all.
- **The per-registered-domain limit is a non-issue** — each customer domain is a distinct registered domain. It only bites if many tenants are subdomains of one apex (a parent company onboarding 60 brands under one domain would hit 50/week).
- **New onboarding is comfortable but not infinite:** 300 orders / 3 h ≈ 2,400/day. Fine unless we onboard >100 domains/hour.
- **The limits that actually bite are the failure limits, and they are not adjustable.** 5 authorization failures per identifier per hour. A customer who points DNS at us before we are ready, or who half-configures, burns through that in minutes. On-demand TLS without a hard `ask` gate is how you get an account-wide outage.
- **Caddy's own internal throttle is 10 ACME attempts per ACME account per 10 seconds**, i.e. 1 issuance/second. A cold start of a 5,000-domain fleet with an empty certificate cache therefore takes **≥5,000 seconds (~83 minutes)** before the last customer is served, assuming zero failures. Persistent shared storage (DynamoDB/S3 via CertMagic) makes this a disaster-recovery number rather than a routine one — but it is the number that applies the day the cert store is lost or has to be rebuilt.
- **Caddy backs off for up to 30 days after repeated failures, with at most one day between attempts.** A customer who fixes their DNS can therefore wait up to a day for the next attempt unless we force it. ([Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https))

---

## 3. Options

### Option A — ALB HTTPS listener + one ACM certificate per domain

Each customer domain gets its own ACM cert, attached to an ALB listener as an SNI cert. Host-header listener rules (or a single catch-all to the existing target group) route to the app.

**How it scales:** `ceil(N / 25)` ALBs at the default quota. Each ALB has a *different* DNS name, so either each customer CNAMEs to a shard-specific hostname (leaks our topology, and rebalancing a shard means asking the customer to change DNS — unacceptable), or we front it with a Route 53 record per domain in a zone we own and tell customers to CNAME to `<id>.customers.spacemarvel.com`. The second is the only workable form, and it adds a per-domain Route 53 record and a DNS indirection hop to every redirect.

**Verdict: this is the option the constraint kills.** Not because of cost, but because the cert ceiling forces horizontal ALB sharding, and ALB sharding is visible in DNS.

### Option B — CloudFront standard distributions + packed SAN certificates

`ceil(N / 100)` standard distributions; each carries one ACM certificate with up to 100 SANs (needs the SAN quota raised 10 → 100). ALB stays as the origin.

**Cost is excellent. The operational model is the problem**, and it is worth quantifying precisely because the quantification is what rules it out.

Two distinct blast radii, often conflated:

1. **Onboarding blast radius (annoying).** ACM certificates are immutable. Adding domain #37 to a 100-SAN cert means requesting a *new* certificate with 37 names. Names whose validation CNAME is still in DNS revalidate instantly; any name whose CNAME has been removed goes `PENDING_VALIDATION`, and after 72 h the **whole certificate** times out. Existing customers keep serving on the old cert — but **the new customer cannot be onboarded until the stale domain is found and evicted.**
2. **Renewal blast radius (severe).** ACM renews a certificate as a unit. AWS does not document partial renewal, so the conservative assumption is all-or-nothing: **one customer who deleted their validation CNAME causes a 100-name certificate to fail renewal, and 99 unrelated customers lose TLS at expiry.**

The probability that a given 100-name cert contains at least one broken validation record, where `p` is the per-domain probability that a customer's CNAME has lapsed:

| Names per cert | p = 1% | p = 3% | p = 5% |
| --- | --- | --- | --- |
| 25 | 22.2% | 53.3% | 72.3% |
| 50 | 39.5% | 78.2% | 92.3% |
| **100** | **63.4%** | **95.2%** | **99.4%** |

At 5,000 domains packed into 50 certs with a *charitable* 1% lapse rate, **~32 of 50 certificates are expected to be un-renewable**, each covering 100 customers. And at 5% monthly growth (250 new domains/month) we trigger ~250 cert reissues + distribution updates per month, each with a 63% chance of hitting a blocked validation and needing manual triage. That is a permanent, growing, manual on-call burden that gets worse exactly as the business succeeds.

**Verdict: cheapest on paper, structurally unsound. Rejected on blast radius, not cost.**

### Option C — CloudFront SaaS Manager (multi-tenant distributions), ALB as origin

One multi-tenant distribution holds the shared config (origin = the existing ALB, caching disabled for redirect paths, WAF, security policy). One **distribution tenant** per customer domain. One **CloudFront-managed certificate per tenant** — so the blast radius of a lapsed customer is exactly one customer. One connection group → **one CNAME target for every customer**, which is a one-for-one structural replacement for `cname.vercel-dns.com`.

Per-domain lifecycle maps onto the existing code almost exactly:

| Today (Vercel) | Option C |
| --- | --- |
| `addDomainToVercel` | `CreateDistributionTenant` + `ManagedCertificateRequest` |
| `removeDomainFromVercel` | `DeleteDistributionTenant` |
| `getDomainResponse().verified` | tenant **domain ownership** status |
| `getConfigResponse().misconfigured` | tenant **DNS status** |
| `verifyDomain()` | poll tenant domain status (no separate "kick" call needed) |
| cert renewal | CloudFront, automatically, no code |

**Verdict: chosen.** See §5.

### Option D — On-demand TLS at the edge (Caddy / CertMagic on ECS or EC2, behind an NLB)

Caddy with `on_demand_tls` and an `ask` endpoint pointed at our API; certificates in shared storage (DynamoDB or S3 via CertMagic) so the fleet behaves as a cluster; CA = Let's Encrypt, or ACM-ACME to escape LE's limits.

Genuinely the cheapest at 5,000 domains, and the only option with no per-domain AWS quota whatsoever. What you buy with the savings:

- We own TLS termination, cert storage, cert renewal, clustering, and the cold-start problem described in §2.5.
- The `ask` endpoint becomes a **tier-0 dependency**: if it is slow or down, every first-handshake for a new domain fails. If it is wrong (fails open), a single attacker can walk us straight into a non-adjustable Let's Encrypt failure limit.
- Handshake latency on first contact for a domain ("usually only a few seconds" per Caddy's docs) is borne by a real end user clicking a real link.
- A 30-day backoff ceiling on repeated failures means slow self-healing after a customer-side misconfiguration.
- No CDN. No edge PoPs. Every redirect goes to Mumbai.
- Swapping the CA to ACM-ACME removes the LE limits but **also removes on-demand issuance** (PRE_APPROVED authorization requires per-domain pre-registration plus a customer CNAME) — at which point we have built a worse Option C by hand.

**Verdict: rejected as the primary design. Keep it as the documented escape hatch if CloudFront pricing or quotas turn against us.**

---

## 4. Cost

Prices confirmed 2026-12-14. ap-south-1: ALB **$0.0239/LB-hour**, LCU **$0.008/LCU-hour**, NLB **$0.0239/LB-hour**, NLCU **$0.006**; EC2 on-demand Linux **c7g.large $0.0491/h**, **c7g.xlarge $0.0982/h**; internet egress **$0.1093/GB** after the 100 GB/month global free tier ([AWS Price List API](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSELB/current/ap-south-1/index.csv), same source for EC2 and AWSDataTransfer). CloudFront India: DTO **first 1 TB/month free**, then $0.109/GB; HTTPS requests **first 10 M/month free**, then **$0.012 per 10,000**; DTO to origin (Asia) $0.060/GB. CloudFront SaaS Manager: **first 10 tenants free, 11–200 a flat $20/month, above 200 $0.10 per tenant/month** ([CloudFront pay-as-you-go](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/)). ACM public certs **$0**. 730 hours/month.

> Note on the tenant tiers: because 200 × $0.10 = $20 exactly, the two plausible readings ("$20 base plus $0.10 for each tenant over 200" vs "$0.10 × all tenants above the first 10") produce **identical totals** at every scale modelled. The ambiguity is immaterial. Separately: the SaaS Manager charge does **not** appear in the AWS Price List bulk CSV for CloudFront, so the pricing page is our only source for it — verify in a real bill before relying on it.

### 4.1 Cost that scales with domain count (the decision-relevant number)

| | 50 domains | 500 domains | 5,000 domains |
| --- | ---: | ---: | ---: |
| **A — ALB + per-domain ACM** (`ceil(N/25)` ALBs @ $17.45) | 2 ALBs — **$34.90** | 20 ALBs — **$348.94** | 200 ALBs — **$3,489.40** |
| *A, if per-ALB cert quota raised to 100* | 1 ALB — $17.45 | 5 ALBs — $87.24 | 50 ALBs — $872.35 |
| **B — CloudFront + packed SAN certs** | $0 | $0 | $0 |
| **C — CloudFront SaaS Manager** | **$20.00** | **$50.00** | **$500.00** |
| **D — Caddy on-demand TLS** | $0 | $0 | $0 |

### 4.2 Fully loaded monthly totals, at the §1 traffic assumption

| | 50 | 500 | 5,000 |
| --- | ---: | ---: | ---: |
| **A — ALB + ACM** | | | |
| ALB hours | $34.90 | $348.94 | $3,489.40 |
| LCU (new-connections dimension) | $0.44 | $4.44 | $44.38 |
| Internet egress | $0.00 | $0.00 | $98.37 |
| Route 53 zone + queries | $0.60 | $1.50 | $10.50 |
| ACM | $0.00 | $0.00 | $0.00 |
| **Total** | **$35.94** | **$354.88** | **$3,642.65** |
| **Per domain / month** | **$0.72** | **$0.71** | **$0.73** |
| **B — CloudFront + SAN packing** | | | |
| Origin ALB + LCU | $17.89 | $21.89 | $61.83 |
| CloudFront HTTPS requests | $0.00 | $48.00 | $588.00 |
| CloudFront DTO (India) | $0.00 | $0.00 | $0.00 |
| DTO to origin | $0.24 | $2.40 | $24.00 |
| **Total** | **$18.13** | **$72.29** | **$673.83** |
| **Per domain / month** | **$0.36** | **$0.14** | **$0.13** |
| **C — CloudFront SaaS Manager** | | | |
| Tenant fees | $20.00 | $50.00 | $500.00 |
| Everything else (= Option B) | $18.13 | $72.29 | $673.83 |
| **Total** | **$38.13** | **$122.29** | **$1,173.83** |
| **Per domain / month** | **$0.76** | **$0.24** | **$0.23** |
| **D — Caddy on-demand TLS** | | | |
| Compute (2× c7g.large; 4× c7g.xlarge at 5k) | $71.69 | $71.69 | $286.74 |
| NLB + NLCU | $18.45 | $19.45 | $22.45 |
| Cert storage (DynamoDB on-demand) | $1.00 | $2.00 | $5.00 |
| Internet egress | $0.00 | $0.00 | $98.37 |
| CA (LE $0 / ACM-ACME API calls) | $0.00 | $0.00 | $0.50 |
| **Total** | **$91.14** | **$93.14** | **$413.06** |
| **Per domain / month** | **$1.82** | **$0.19** | **$0.08** |

**Reading the table:** the spread between the sane options at 5,000 domains is **$413 (D) → $674 (B) → $1,174 (C) → $3,643 (A)**. The gap between the recommendation and the cheapest viable alternative is **~$760/month**, or **$0.15 per domain per month** — materially less than one engineer-hour per month of avoided TLS on-call. That is the trade being made, explicitly.

Two honest notes:

- **CloudFront's per-request charge is not free money for this workload.** Short-link redirects are tiny and uncacheable, so we pay $0.012/10k requests for almost no bytes saved. At 500 M requests that is $588/month to move traffic that would cost $98 in raw ALB egress. We are buying edge TLS termination and per-domain certificate management, not CDN economics. If the per-request bill ever dominates, that is the signal to revisit (see §7).
- **Option A's per-domain cost is flat at ~$0.72** across all three scales — it never gets cheaper, because ALB count grows linearly with domains. Every other option amortises.

---

## 5. Decision

**Adopt Option C: CloudFront SaaS Manager multi-tenant distributions, with the existing ALB as the origin and one CloudFront-managed certificate per distribution tenant.**

Chosen because it is the only option where **the failure domain of one customer's DNS is exactly that one customer**, and the only one where AWS — not us — owns certificate renewal. The ~$0.15/domain/month premium over a hand-rolled Caddy fleet buys away an entire category of on-call work.

### 5.1 The scaling ceiling, stated explicitly

The design is sound to **1,000,000 customer domains** (one tenant each), which is the `distribution tenants per AWS account` quota and is adjustable. The nearer binding limits, in the order we would actually hit them:

| Ceiling | Value | Adjustable | When it bites |
| --- | --- | --- | --- |
| **Distribution tenants per account** | **1,000,000** | Yes | 200× past our 5,000-domain horizon |
| Requests/second per distribution | 250,000 | Yes | ~1,300× current peak; shard across multi-tenant distributions if ever reached |
| Data transfer per distribution | 150 Gbps | Yes | not credible for redirect traffic |
| Multi-tenant distributions per account | 500 | Yes | only if we shard for config reasons |
| Connection groups per account | 100 | Yes | only if we isolate tenants (e.g. DDoS blast-radius containment) |
| Aliases per distribution tenant | 100 | Yes | only for customers wanting >100 hostnames on one tenant |
| Tenants per connection group | **not documented** | — | **unknown — this is the one soft spot; confirm with AWS before passing ~10,000 tenants** |

**For planning purposes: the committed ceiling of this design is 5,000 domains with zero quota increases beyond the free-tier default, and ~1,000,000 with routine increases.** Compare Option A, whose ceiling is `25 × (ALBs per region)` = **1,250 domains at default quotas** and whose growth path is to buy more load balancers forever.

### 5.2 What the customer does

One CNAME: `go.customer.com → <connection-group>.cloudfront.net`. Same target for every customer. Apex domains need ALIAS/ANAME at the customer's provider, or an Anycast static IP list if we decide to keep offering an A record (we do not recommend it; the current `www.`-blocking validation in `apps/web/lib/api/domains/utils.ts` suggests subdomains are the norm anyway).

---

## 6. Consequences

**Good**

- Per-domain certificate isolation. One lapsed customer breaks one customer.
- Zero certificate renewal code. CloudFront renews managed certs; nothing of ours runs.
- A single stable CNAME target, which is the one piece of customer-facing UX we must not regress from Vercel.
- The `self-hosted` validation-token mode lets us issue certificates **before** DNS cutover, so existing customers migrate from Vercel with no TLS gap.
- Edge termination in ~600 PoPs; India users stop round-tripping to a single Mumbai ALB for the handshake.
- WAF v2, geo restrictions and per-tenant overrides come along for free.

**Bad / accepted**

- ~$0.23/domain/month at 5,000 domains, vs ~$0.08 for a self-run proxy. Accepted; see §4.
- CloudFront per-request pricing is the dominant variable cost for an uncacheable workload (§4, second honest note).
- **Hard dependency on a service that is young.** Multi-tenant distributions are recent; the API surface and pricing may move. Pricing is not yet in the bulk Price List API.
- **The apex-domain A-record affordance is lost** without Anycast static IPs ($0.005/IP-hour). `DUB_CUSTOM_DOMAIN_A_RECORD` and the DNS-instructions email both have to change, and some customers will need to move DNS providers to get ALIAS support.
- Multi-tenant distributions do not support: continuous deployment, OAI, dedicated-IP SSL, WAF Classic, legacy standard logging, min/default/max TTL fields, `ForwardedValues`, `PriceClass`, trusted signers, CloudFront Functions network calls. `PriceClass` in particular means **no ability to restrict to cheap edge regions** — check that against the India egress rates before go-live.
- Certificates are CloudFront-only and non-exportable. There is no "take our certs and leave" path; exiting CloudFront means reissuing every certificate.
- One pending certificate request per tenant serialises retries for a given customer.
- Two AWS regions in play: tenant certificates live in **us-east-1** regardless of our ap-south-1 footprint.

**Neutral**

- The ALB does not go away; it becomes a private origin. Keep exactly one.
- We still need a reconciliation cron. Its job changes from "ask Vercel" to "ask CloudFront for tenant domain-ownership and DNS status", and it gains a job it does not have today: **alarm on certificates approaching renewal whose validation is broken.**

---

## 7. What would force a revisit

Re-open this ADR if any of these becomes true:

1. **AWS publishes, in writing, an achievable ALB certificate-per-LB quota in the high hundreds or more.** That is the only thing that would make Option A competitive, and it would still leave the ALB-sharding-visible-in-DNS problem.
2. **CloudFront request pricing exceeds ~40% of the total custom-domain bill**, or we pass ~2 B redirects/month. At that point the CDN is costing more than the TLS management is worth and Option D's economics flip decisively.
3. **SaaS Manager tenant pricing changes**, or AWS introduces a per-tenant charge materially above $0.10/month. At $0.50/tenant/month the 5,000-domain bill is $2,500 and Option D wins outright.
4. **We discover a hard, non-adjustable limit on tenants per connection group.** This is currently undocumented and is the single unverified assumption in the decision. Confirm it with AWS before passing ~10,000 tenants.
5. **A customer requirement forces apex A records at scale** and the Anycast static IP list turns out to be more expensive than modelled.
6. **ACM ACME gains live challenge support** (removing `PRE_APPROVED`-only authorization) *and* ACME certificates become bindable to CloudFront/ALB. Either change makes the self-managed options materially cheaper to operate.
7. **We need to serve a region AWS CloudFront does not cover well**, or sovereignty rules force termination inside a specific jurisdiction.
8. **Routine re-check:** ALB cert quota, CloudFront tenant quotas and pricing, and Let's Encrypt rate limits should be re-verified every 6 months. Everything in §2 and §4 is a live number.

---

## 8. Migration: which seams to cut

Not an implementation plan. These are the boundaries to cut along, in the order that keeps the blast radius small.

**Seam 1 — the provider interface.** `apps/web/lib/api/domains/*-vercel.ts` are already single-purpose functions with narrow signatures. Define a `CustomDomainProvider` port with roughly six methods (`attach`, `detach`, `getStatus`, `getDnsRequirements`, `triggerVerify`, `listStale`) and make the Vercel implementations the first adapter. Nothing else moves yet. This is the only change that must land before any AWS work starts, and it is mechanical.

**Seam 2 — the two status concepts, which are currently conflated.** The cron at `apps/web/app/(ee)/api/cron/domains/verify/route.ts` collapses Vercel's `verified` (ownership) and `misconfigured` (DNS pointing at us) into a single boolean `domain.verified`. CloudFront exposes these as two independent tenant fields (**domain ownership** and **DNS status**), and on AWS they genuinely can diverge — ownership can be valid while DNS points elsewhere, and vice versa. Split the column before porting the provider, or the migration will quietly lose information. A third state is needed and absent today: **certificate health** (is the managed cert issued, and is renewal on track).

**Seam 3 — the hardcoded DNS instructions.** `apps/web/lib/domain-connect/constants.ts` (`DUB_CUSTOM_DOMAIN_A_RECORD = "76.76.21.21"`) and `packages/email/src/templates/domain-dns-instructions.tsx` both bake in Vercel's anycast IP. These must become provider-derived, not constants — the CloudFront connection group endpoint is discovered at runtime via `ListConnectionGroups`, and apex handling differs. This seam also touches the Domain Connect apply route (`apps/web/app/api/domains/[domain]/domain-connect/apply/route.ts`), which templates DNS records for one-click providers.

**Seam 4 — the nameserver-delegation path.** `configure-vercel-nameservers.ts` (used by `claim-dot-link-domain.ts` and `finalize-premium-domain-registration.ts`) is a *different* model: Vercel runs the whole DNS zone. There is no CloudFront equivalent; the AWS analogue is a Route 53 hosted zone we create and delegate to. **Decide explicitly whether to keep the registrar/premium-domain flow at all** — it is a separate product surface from BYO custom domains and it is reasonable to drop it for self-hosting rather than rebuild it.

**Seam 5 — the reconciliation cron's contract.** Today it is a 30-domain-per-hour poll of a third-party API, flipping one boolean. On AWS it becomes: poll tenant status, poll certificate status, and — new — **alarm on certificates within N days of expiry whose validation path is broken.** The 14/28/30-day email-and-delete ladder in `handleDomainUpdates` can be kept as-is; only the signal feeding it changes. Note the hardcoded `notIn` list of Dub-owned domains in that route is dead weight for this fork and should go.

**Seam 6 — call sites that assume Vercel semantics.** Roughly nineteen files import the Vercel helpers (`apps/web/app/api/domains/route.ts`, `.../[domain]/route.ts`, `.../[domain]/verify/route.ts`, `app/(ee)/api/admin/domains/refresh/route.ts`, the three importer routes, `lib/jobs/handlers/domain-deleted-job.ts`, `lib/api/domains/get-domain-response.ts`, and others). Once Seam 1 exists these are find-and-replace; without it they are nineteen independent rewrites. Note `isProxiedDomain()` in `lib/api/domains/utils.ts` hardcodes `go.zillow.com` — an upstream Dub artefact that should be deleted or made configuration.

**Order:** Seam 1 → Seam 2 → stand up a multi-tenant distribution and tenant lifecycle behind the port with a feature flag → Seam 3 → migrate existing domains using `ValidationTokenHost: self-hosted` so certs are issued before DNS cutover → Seam 5 → Seam 4 decision → delete the Vercel adapter.

---

## 9. Sources

Checked 2026-12-14.

- [Quotas for your Application Load Balancers](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-limits.html)
- [Elastic Load Balancing endpoints and quotas](https://docs.aws.amazon.com/general/latest/gr/elb.html)
- [Elastic Load Balancing pricing](https://aws.amazon.com/elasticloadbalancing/pricing/)
- [AWS Price List API — AWSELB, ap-south-1](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSELB/current/ap-south-1/index.csv)
- [AWS Price List API — AmazonEC2, ap-south-1](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-south-1/index.csv)
- [AWS Price List API — AWSDataTransfer](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AWSDataTransfer/current/index.csv)
- [AWS Certificate Manager quotas](https://docs.aws.amazon.com/acm/latest/userguide/acm-limits.html)
- [ACM DNS validation](https://docs.aws.amazon.com/acm/latest/userguide/dns-validation.html)
- [ACM managed certificate renewal](https://docs.aws.amazon.com/acm/latest/userguide/managed-renewal.html)
- [ACM — issuing certificates through ACME](https://docs.aws.amazon.com/acm/latest/userguide/acm-acme-issuance.html)
- [AWS Certificate Manager now supports the ACME protocol (2026-07-06)](https://aws.amazon.com/about-aws/whats-new/2026/07/aws-certificate-manager-acme)
- [Automate public TLS certificate issuance with ACME support in ACM](https://aws.amazon.com/blogs/aws/automate-public-tls-certificate-issuance-with-acme-support-in-aws-certificate-manager/)
- [AWS Certificate Manager pricing](https://aws.amazon.com/certificate-manager/pricing/)
- [CloudFront quotas](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudfront-limits.html)
- [Quotas on using SSL/TLS certificates with CloudFront](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cnames-and-https-limits.html)
- [Understand how multi-tenant distributions work](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/distribution-config-options.html)
- [Request certificates for your CloudFront distribution tenant](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/managed-cloudfront-certificates.html)
- [Create custom connection group](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/custom-connection-group.html)
- [CloudFront pay-as-you-go pricing](https://aws.amazon.com/cloudfront/pricing/pay-as-you-go/)
- [CloudFront FAQs](https://aws.amazon.com/cloudfront/faqs/)
- [Let's Encrypt rate limits (page updated 2026-08-05)](https://letsencrypt.org/docs/rate-limits/)
- [Caddy — Automatic HTTPS / On-Demand TLS](https://caddyserver.com/docs/automatic-https)
