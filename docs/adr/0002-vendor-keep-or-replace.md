# ADR 0002 - Keep-or-replace decision and exit plan per service

- **Status:** Proposed - needs owner sign-off
- **Date:** 2026-12-16
- **Backlog:** DP-17.3 (depends on DP-17.1 cost model, DP-17.2 residency)
- **Deciders:** platform / infra, plus the business owner for cost and legal calls
- **Scope:** the third-party data and queue services behind the redirect and analytics path. Not hosting (AWS) or payments.

This is a draft recommendation, not a decision. Cost figures are not available until
`docs/cost-model.md` is filled in, so each "Keep" below is conditional on that.
Vendor capabilities are as recorded in `docs/data-residency.md` (2026-12-15) and should
be re-checked on the vendors' pages before acting.

## 1. Context

Three services bill per event and hold personal data outside India: Tinybird (click,
lead, sale, audit and API-log events), Upstash Redis (link cache, rate limits,
blocklists, click streams) and QStash (job and webhook payloads). The cost of leaving
a vendor is lowest before the code is deeply coupled to it; this ADR records how
coupled we are and what leaving costs.

## 2. Recommendation summary

| Service       | Recommendation           | Why                                                                                      | Revisit when                                              |
| ------------- | ------------------------ | ---------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Tinybird      | **Keep**, plan exit      | Whole analytics product is built on its pipes. Rewrite is large. No India region, but s.16 is not in force | Cost model shows Tinybird as the top line item; or a country restriction is notified; or an India customer needs in-country storage |
| Upstash Redis | **Keep, or move region** | Standard Redis protocol. Cheapest exit of the three. ap-south-1 is available             | Redis spend above a self-run ElastiCache at the same load; or prod region found to be outside our target |
| QStash        | **Keep**, plan exit      | Narrow surface (one client module and ~30 call sites). No India region at any tier       | Message volume or retries dominate cost; or legal requires in-country queue |

## 3. Per-service analysis

### 3.1 Tinybird

- **Used for:** event ingest (`lib/tinybird/*`, `POST /v0/events`), analytics pipes
  behind the dashboards and API, audit and API logs.
- **Coupling: high.** Pipes and datasources are defined in `packages/tinybird` and queried
  across the product. Ingest is plain HTTP, so writing is portable; reads are
  Tinybird-flavoured SQL pipes, which is where the cost sits.
- **Exit options:** (a) new Tinybird workspace in another region, backfilled from an
  S3 sink; no in-place move. (b) ClickHouse (self-run on EC2/ECS, or a managed
  ClickHouse offering in ap-south-1 if one exists, `TODO(verify)`). Tinybird is built on
  ClickHouse, so the SQL is closest to portable.
- **Exit cost:** reimplement every pipe as an API route or query; rebuild ingest
  batching and TTLs; operate ClickHouse ourselves. Estimate: `TODO(effort)`, expect weeks, not days.
- **Cheap hedge today:** keep a raw event copy in S3 so a future backfill is possible.
  `TODO(owner)`: decide whether to add it.

### 3.2 Upstash Redis

- **Used for:** link cache, rate limiting, blocklists (DP-5.1), click-dedup cache,
  click streams consumed by crons.
- **Coupling: medium.** Uses the HTTP REST client (`@upstash/redis`) and Upstash
  ratelimit. Streams and plain commands are standard Redis.
- **Exit options:** new Upstash DB in ap-south-1; or ElastiCache/Valkey in ap-south-1
  behind a thin REST-compatible client swap.
- **Exit cost:** swap the client in `lib/upstash/*`, point rate-limit at the new store,
  warm the link cache (it is a cache, so no data migration is needed for it; blocklists
  must be re-seeded from the DB or DP-5.5 seed). Estimate: `TODO(effort)`, days.
- **Risk to watch:** latency from an app in ap-south-1 to a US Redis on every
  redirect. Measure in DP-13.1 before deciding region.

### 3.3 QStash

- **Used for:** cron fan-out, webhook delivery with callbacks, workflows
  (`lib/cron/index.ts`, `lib/jobs/send-workflows.ts`, `lib/webhook/qstash.ts`).
- **Coupling: medium.** Features we rely on: scheduled delivery, retries, callbacks and
  failure callbacks, flow control, workflows, signed requests (DP-2.6).
- **Exit options:** SQS plus EventBridge Scheduler (already planned for schedules in
  DP-2.2) with Lambda or an in-app worker for delivery; or self-hosted queue.
- **Exit cost:** reimplement retry and callback semantics, signature verification and
  flow control; rework every call site that passes `url`/`callback`. Workflows
  (durable multi-step jobs) are the hardest part. Estimate: `TODO(effort)`.
- **Residency:** no India region, so this is the only service where staying means
  accepting a permanent out-of-country queue. Payloads can hold personal data
  (webhook bodies include customer email and name).

## 4. Decision rule

Keep a vendor while all of these hold, checked at each quarterly review:

1. Cost per 1k clicks (`docs/cost-model.md`) is below the price floor of our cheapest tier.
2. Production region matches what the privacy notice says (`docs/data-residency.md` section 7).
3. No s.16 country restriction or SDF notification affects the vendor's country.
4. A tested exit path still exists (the cheap hedges above are in place).

## 5. Consequences

- Nothing changes in code from this ADR. It commits us to the cost model, the S3 event
  copy decision, and the quarterly review.
- If the owner rejects "Keep" for QStash because of residency, the exit is SQS plus
  EventBridge and should be scheduled alongside DP-2.2, not after it.

## 6. Open items

- `TODO(owner)` sign-off on each row of section 2.
- `TODO(price)` cost-model inputs from DP-17.1.
- `TODO(effort)` engineer estimates for each exit.
- `TODO(counsel)` whether out-of-country processing needs more than notice naming the countries.
