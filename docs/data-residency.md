# Data residency and DPDP position (DP-17.2)

Status: research complete, **one open item** — the production runtime env has not been read.
Date: 2026-12-15. Fork of dubinc/dub, app on EC2 `ap-south-1`.

> This is an engineering record, not legal advice. The open questions in the last
> section need counsel.

---

## 1. The headline: residency is not the problem

**DPDP section 16, the only cross-border provision in the Act, is not yet in force.**
It commences **13 May 2027**, together with almost every other substantive obligation
(notice, consent, retention, security, breach notification, grievance redressal).

- s.16(1) is a **negative list**: transfer is permitted to any country unless the
  Central Government notifies a restriction. **No country has ever been notified.**
  There is no adequacy regime, no SCCs, no transfer-impact assessment.
- **Rule 15** (DPDP Rules 2025) adds no general export condition. Its only hook is
  about making data available to a _foreign State or State-controlled entity_. No
  order under it has been issued.
- **Rule 13(4)** is the real localisation power, but it binds only **Significant Data
  Fiduciaries** on categories the government specifies. No SDF has been notified and
  no category specified.
- The Data Protection Board is constituted on paper but **has no members**, and there
  has been no enforcement action.

**So hosting click data in us-east-1 is not currently unlawful, and moving everything
to Mumbai would satisfy none of the obligations that actually bite.** Residency is the
least urgent part of DP-14.

### What does bite, and is location-agnostic

| Obligation                       | Source                             | Note                                                                                                         |
| -------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Lawful basis                     | s.4, s.7                           | **See §4 — this is the real problem**                                                                        |
| Notice                           | s.5 + Rule 3                       | Rule 3 does **not** require a retention period, contrary to many summaries                                   |
| **Minimum 1-year log retention** | **Rule 8(3)**                      | Personal data, _traffic data and logs_. Cuts directly against aggressive deletion                            |
| 1-year log retention (security)  | Rule 6(1)(e)                       | Separate, same effect                                                                                        |
| **DPA with every processor**     | **Rule 6(1)(f) + s.8(2)**          | Statutory, not best practice. Affects every vendor in §2                                                     |
| Breach notification              | s.8(6) + Rule 7                    | **Stricter than GDPR**: no risk threshold, every breach, every affected person, "without delay" + 72h detail |
| Published contact + grievance    | s.8(9) + Rule 9, s.13 + Rule 14(3) | 90-day response limit                                                                                        |
| DPO                              | s.10(2)(a)                         | **Only for Significant Data Fiduciaries. We are not one.**                                                   |

Territorial scope is s.3(b): processing outside India is in scope anyway when offering
goods or services to people in India. Moving region does not move us out of scope.

---

## 2. Where each data-holding service sits

| Service                              | Holds                                       | Configured region                                                                   | India region available?                                                     | Migration                                                  |
| ------------------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **AWS RDS / S3 / ALB / EventBridge** | The database, everything                    | **ap-south-1**                                                                      | Yes, in use                                                                 | n/a                                                        |
| **Tinybird**                         | Click, lead, sale, audit and API-log events | `api.us-east.aws.tinybird.co` (dev-confirmed, **prod unverified**)                  | **NO** — 10 regions, none in India                                          | New workspace + S3-sink backfill. No in-place move         |
| **Upstash QStash**                   | Job and webhook payloads                    | `qstash-us-east-1.upstash.io` (dev-confirmed via `QSTASH_URL`, **prod unverified**) | **NO** — EU and US only                                                     | None. Hardest blocker                                      |
| **Upstash Redis**                    | Link cache, rate limits, blocklists         | localhost shim in dev, **prod unverified**                                          | **YES** — ap-south-1 is a valid primary                                     | Primary-region move undocumented; new DB + restore         |
| **Resend**                           | Email content, logs, webhook payloads       | not configured (SMTP used instead)                                                  | **NO** — and region controls _sending only_; **all stored data is US-only** | None possible. A $50/mo add-on can disable content storage |
| **Axiom**                            | Request logs                                | unset                                                                               | **NO** — US East / EU Central only                                          | None. Dataset region immutable                             |
| **Google Safe Browsing**             | Destination URLs                            | single global endpoint                                                              | **NO** — no regional endpoints                                              | n/a (stateless)                                            |

**Correction (2026-12-15).** An earlier draft of this section said QStash was "pinned
in application code" and that production reached us-east-1 "whether or not the variable
is set". Both were wrong. `lib/cron/index.ts:4` and `:17` and
`lib/jobs/send-workflows.ts:10` read
`process.env.QSTASH_URL || "https://qstash-us-east-1.upstash.io"` — a **fallback**, which
applies only when `QSTASH_URL` is unset. The variable is set in `apps/web/.env` on the
development box, so the region is configuration, not code.

That does not change the conclusion, only the reason for it. Upstash publishes **no India
QStash region at any tier**, so `QSTASH_URL` is freely settable and there is nothing to
set it to. QStash remains the one service on this list with no migration path at all:
every other row has an answer, even an expensive one.

Operational note: **ap-south-1 ships lower default service quotas** than most regions
(20 DB instances vs 40, 20 subnet groups vs 50). Raise them before a migration, not
during one.

---

## 3. What personal data actually leaves, and the surprise

### Click events do NOT carry real visitor IP or geo on this deployment

`apps/web/lib/tinybird/record-click.ts:110-121` gates IP and geolocation on
`process.env.VERCEL === "1"`. **Nothing sets `VERCEL`** — not the Dockerfile, not
buildspec, not deploy.sh. So every click event ships constants from
`packages/utils/src/constants/localhost.ts`:

```
ip      = "63.141.57.109"
geo     = San Francisco, CA, US (lat 37.7695, long -122.385)
```

Two consequences, pulling in opposite directions:

1. **Privacy exposure from click events is far smaller than assumed.** DP-14.2's
   premise — "click events carry IP and geo into Tinybird" — is **factually wrong on
   this deployment**. They carry a constant.
2. **The analytics product is broken.** Every per-country and per-city breakdown shows
   San Francisco, US. Customers pay for those numbers.

Related, and worse for correctness: `getIdentityHash`
(`lib/middleware/utils/get-identity-hash.ts`) resolves the IP via a helper that reads
only `x-real-ip`. An **AWS ALB sets `X-Forwarded-For`, never `X-Real-IP`**, so it
falls back to the same constant and `identity_hash` becomes a hash of the user-agent
alone. Since that is the click-dedup key, **all visitors sharing a user-agent collapse
into one click per link per hour.** That is a material undercount, independent of
privacy. Worth its own backlog row.

### What does carry real personal data

| Path                 | Data                                                                                                                     | Where                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------- |
| **Audit logs**       | **Real visitor/user IP** (`x-forwarded-for`), user-agent, actor name                                                     | Tinybird, 1-year TTL               |
| **API logs**         | **Full request and response bodies** — customer and partner **email and name** for `/customers`, `/partners`, `/track/*` | Tinybird, 90-day TTL               |
| Webhooks / postbacks | Customer email, name, click data                                                                                         | Arbitrary customer-configured URLs |
| SMTP                 | Recipient email, name, magic links, payout amounts                                                                       | Relay unknown                      |

**API-log masking does not cover PII.** `lib/api-logs/mask-sensitive-fields.ts` masks
tokens and secrets; `email` and `name` are never masked. This is the single largest
real exposure found, and it is not a residency issue — it is a masking issue.

### Leaks to upstream Dub

- **105 email templates** load a remote image from `assets.dub.co` → recipient IP and
  open time to Dub's CDN.
- Email templates and support UI build avatar URLs as `${OG_AVATAR_URL}${email}` —
  **the recipient's email address in a URL fetched from `api.dub.co`**.
- `next.config.js` carries **upstream Dub's Plausible site id**, so our own dashboard
  analytics report into Dub's property.

These are not DPDP findings so much as "we are telling a third party who our users
are". They belong with DP-15 (rebrand), and they are more urgent than logos.

---

## 4. The real DPDP problem: lawful basis, not location

**Section 7's list of legitimate uses is closed and exhaustive, and there is no
legitimate-interests ground.** This is the largest divergence from GDPR Art 6(1)(f).

A person who clicks a short link:

- is a **Data Principal** (s.2(j)) — no contract, account or relationship required;
- has given no consent, so s.4(1)(a) is unavailable;
- is not covered by any of s.7(b)–(i), which are State, legal, medical and employment
  grounds.

The only candidate is **s.7(a)** — data the person "voluntarily provided". Whether
clicking a link voluntarily provides your IP to an intermediary you did not choose is
genuinely unsettled; the Act's own illustrations are about people deliberately handing
data to a merchant. **Do not rely on s.7(a) for third-party click telemetry without
counsel.**

The Rules then break down for non-users:

- **Rule 7(1)** requires breach notice "through her user account or any mode of
  communication registered by her". A click-logged third party has neither, and the
  Rules provide no substitute — no public notice, no Board-authorised alternative.
- **Rule 14(2)** frames rights requests as coming from someone "to whom she has
  previously given consent".

**Is an IP address personal data under DPDP?** Genuinely ambiguous, and more so than
under GDPR. DPDP s.2(t) says "data about an individual who is identifiable by or in
relation to such data" — it names no online identifiers, has no recitals, no
_Breyer_-style "means reasonably likely" test, and no case law. Design as though it is;
do not build an argument that depends on it not being.

**The practical consequence here is unusually favourable:** because click events record
a constant rather than a real IP (§3), the hardest lawful-basis question largely does
not arise for click telemetry today. It does arise for audit logs.

---

## 5. Open items

1. **Production env not read.** `/home/ec2-user/.env` on the app host is the real
   config; it is not in the repo. Production regions for Tinybird, Upstash Redis,
   Resend and object storage are therefore **unverified**. One names-and-hosts-only
   read closes this and closes DP-17.2.
2. Whether the Next.js Plausible proxy forwards `x-forwarded-for` upstream.
3. Whether the production SMTP relay forwards off-box, and to where.
4. **Google Safe Browsing's free tier is non-commercial use only** — a licensing
   question for DP-4.1, separate from residency.

## 6. For counsel

- Can s.7(a) support click telemetry from people who never contracted with us?
- How is s.8(6)/Rule 7 breach notification discharged toward people reachable only by
  an IP in a log?
- Is a raw IP, possibly CGNAT-shared, "about an individual" under s.2(t)?
- Does Rule 8(3)'s one-year floor apply to click logs, and does it override s.8(7)
  erasure?

---

## 7. Per-service verification checklist (DP-17.2, added 2026-12-16)

Section 2 covers the services we found. This closes the "every service" acceptance by
adding the ones it omitted and turning the unverified rows into a fill-in checklist.
Nothing here was read from production; every `TODO(verify)` needs the app host's env,
names and hosts only, never secrets.

| Service                      | Env var to read (host part only)            | Expected if correct                      | Prod region found | DPDP position                                                                 |
| ---------------------------- | ------------------------------------------- | ---------------------------------------- | ----------------- | ----------------------------------------------------------------------------- |
| AWS RDS                      | `DATABASE_URL`                              | `*.ap-south-1.rds.amazonaws.com`         | `TODO(verify)`    | In India. No s.16 question                                                    |
| Object storage (S3)          | `STORAGE_REGION`, `STORAGE_ENDPOINT`        | `ap-south-1`                             | `TODO(verify)`    | In India if so; uploads can contain personal data (avatars, attachments)      |
| Tinybird                     | `TINYBIRD_API_URL`                          | `api.us-east.aws.tinybird.co` (dev)      | `TODO(verify)`    | Outside India, no India option. Allowed until s.16 is in force and a country is notified |
| Upstash Redis                | `UPSTASH_REDIS_REST_URL`                    | Region shown in the Upstash console      | `TODO(verify)`    | Outside India unless created in ap-south-1. Move is a new DB + restore        |
| Upstash QStash               | `QSTASH_URL`                                | `qstash-us-east-1.upstash.io`            | `TODO(verify)`    | Outside India, no India option at any tier                                    |
| Upstash Vector               | `UPSTASH_VECTOR_REST_URL`                   | Console region                           | `TODO(verify)`    | Embeddings of link metadata. Confirm whether it is used at all                |
| SMTP relay                   | `SMTP_HOST`                                 | Provider and region unknown              | `TODO(verify)`    | Carries recipient email, name, magic links. Needs a DPA (Rule 6(1)(f))        |
| Resend                       | `RESEND_API_KEY` present?                   | Unset                                    | `TODO(verify)`    | If set, all stored data is US-only. Prefer unset                              |
| Axiom                        | `AXIOM_*`                                   | Unset                                    | `TODO(verify)`    | US/EU only. Logs may carry PII; keep off until masking is fixed               |
| Stripe                       | n/a                                         | Vendor-defined                           | n/a               | Payment data; Stripe is its own controller for card data. TODO(counsel)       |

### How to close the checklist

1. On the app host, print only the host portion of each variable above, for example
   `sed -E 's#(.*://)?([^/:@]*@)?([^/:?]+).*#\3#'` over the value. Do not paste values
   with tokens or passwords.
2. For Upstash products, host names do not always name the region: read it from the
   console for each database.
3. Fill the "Prod region found" column and update section 2 if production differs from
   the dev box.
4. For every vendor with personal data, record that a DPA exists. `TODO(owner)`.

### What the findings mean for the privacy notice (DP-14.2)

- The notice should name the countries personal data is processed in. Based on
  section 2, that is India (RDS, compute) plus the United States for Tinybird, QStash
  and, if configured, Redis, Resend and Axiom, subject to the production check above.
- Do not claim "data stays in India". It is false for Tinybird and QStash and cannot be
  made true without replacing them (see `docs/adr/0002-vendor-keep-or-replace.md`).
