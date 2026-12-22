# Cost model: Tinybird, Upstash Redis, QStash (DP-17.1)

Status: **Proposed - needs owner sign-off.** Date: 2026-12-16.

> **Every number in this file is an estimate or an input, not a measurement.**
> No vendor prices are stated: the price cells are `TODO(price)` inputs to fill from the
> vendors' current pricing pages and our actual plan. Usage-per-click figures come from
> reading the code and must be confirmed with the load tests (DP-13.1, DP-13.2).

These three services bill per event or per request. The model is a spreadsheet in
prose: fill the inputs in section 1, apply the formulas in section 3, record the result
in section 4.

## 1. Inputs (set these first)

| Symbol | Meaning                                              | Value        |
| ------ | ---------------------------------------------------- | ------------ |
| `C`    | Redirect requests per month (all, including bots)    | `TODO(C)`    |
| `u`    | Share of redirects that record a click (not cached/deduped, not excluded) | `TODO(u)` |
| `D`    | Distinct workspaces with traffic                     | `TODO(D)`    |
| `W`    | Webhook / postback deliveries per month              | `TODO(W)`    |
| `L`    | Link creates + updates per month                     | `TODO(L)`    |
| `Q_c`  | Cron and workflow messages per month (section 2.3)   | from 2.3     |
| `T`    | Tinybird read queries per month (dashboards + API)   | `TODO(T)`    |

Suggested scenarios to run: `C` = 1M, 10M, 100M per month. Choose `u` from a staging
sample, not a guess; the click-dedup key is currently degraded (see
`docs/data-residency.md` section 3), so `u` may be overstated until that is fixed.

## 2. Usage per unit (from the code, to be confirmed)

### 2.1 Tinybird

- Each recorded click is **one** `POST /v0/events?name=dub_click_events&wait=true`
  (`lib/tinybird/record-click.ts`). Leads, sales, audit logs and API logs are separate
  datasources with their own event counts.
- Reads: dashboard and API analytics pipes, each a billed query. Count them as `T`.
- Storage: rows kept per TTL (audit logs 1 year, API logs 90 days per
  `docs/data-residency.md`). Row size `B` bytes: `TODO(B)`, measure from the
  datasource.
- Billing dimensions to confirm on the vendor page: data ingested, data stored,
  queries / processed bytes, and any minimum plan fee. `TODO(price)`.

### 2.2 Upstash Redis

Per recorded click the code performs roughly:

| Operation                                       | Commands |
| ----------------------------------------------- | -------- |
| Link cache read on redirect                     | 1 to 2   |
| `recordClickCache.set` (identity dedup)         | 1        |
| `publishLinkClickEvent` stream append           | 1        |
| `publishWorkspaceClickEvent` stream append      | 1        |
| `clickIdCache` set (only when `shouldCacheClickId`) | 0 to 1 |

So `r_click` is about 4 to 6 commands per recorded click, plus 1 to 2 on non-recorded
redirects (`r_redirect`), plus stream consumption by the aggregate crons and rate-limit
and blocklist checks. **Confirm `r_click` and `r_redirect` by counting commands on a
staging Redis during DP-13.1.** Also note storage (link cache, streams) and the
bandwidth dimension. `TODO(price)`.

### 2.3 QStash

QStash is **not per click.** Messages come from:

- cron dispatchers fanning out workers (`docs/cron-triage.md`: 16 KEEP crons; count
  messages per run from the route code),
- webhook and postback deliveries (`lib/webhook/qstash.ts`): one publish plus a
  callback per delivery, and retries,
- workflows (`lib/jobs/send-workflows.ts`) and imports/exports.

`Q_c` = sum over kept crons of (runs per month x messages per run). Fill this from the
schedule table in `docs/cron-triage.md`. QStash counts retries and callbacks as extra
messages: multiply by `(1 + retry rate)` and add 1 per callback. `TODO(price)`.

## 3. Formulas

```
tinybird_events   = C * u                    (clicks)  + leads + sales + audit + api_logs
tinybird_cost     = ingest_price * tinybird_events * B
                  + storage_price * stored_GB
                  + query_price * T
                  + plan_minimum

redis_commands    = C * u * r_click + C * (1 - u) * r_redirect + background_commands
redis_cost        = command_price * redis_commands
                  + storage_price * redis_GB + bandwidth_price * redis_egress_GB
                  (or the fixed-plan price if a fixed plan fits, whichever is lower)

qstash_messages   = Q_c + (W * (2 + retry_rate)) + workflow_messages
qstash_cost       = message_price * qstash_messages   (or fixed-plan price)

total_monthly     = tinybird_cost + redis_cost + qstash_cost
cost_per_1k_clicks = total_monthly / (C * u / 1000)
```

Which line item dominates is the point of the exercise: expect Tinybird and Redis to
scale with `C`, QStash to scale with `W` and cron count and so stay small until webhooks
grow. Treat that as a hypothesis to check, not a result.

## 4. Result table (fill after section 1)

| `C` per month | Tinybird | Upstash Redis | QStash | Total | Per 1k clicks |
| ------------- | -------- | ------------- | ------ | ----- | ------------- |
| 1M            | `TODO`   | `TODO`        | `TODO` | `TODO` | `TODO`       |
| 10M           | `TODO`   | `TODO`        | `TODO` | `TODO` | `TODO`       |
| 100M          | `TODO`   | `TODO`        | `TODO` | `TODO` | `TODO`       |

## 5. Decisions this feeds

- DP-17.3 (`docs/adr/0002-vendor-keep-or-replace.md`): the "keep" call is only as good
  as the break-even where a self-run alternative becomes cheaper.
- DP-9.1 tier table: price tiers must sit above `cost_per_1k_clicks` at each tier's
  click quota.
