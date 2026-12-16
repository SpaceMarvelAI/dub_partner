# Go-live criteria to open public signups (DP-18.4)

Status: **Proposed - needs owner sign-off.** Date: 2026-12-16.

Public signup stays closed (invite-only or waitlist, DP-18.1) until every **required**
line below is met and recorded here with a date and a name. This is a checklist, not a
judgement call: if a line is unmet, signups do not open, whatever the commercial
pressure. Thresholds marked `TODO(threshold)` need the owner to set a number; the
backlog does not fix them.

Release decision owner: `TODO(owner)`. Sign-off date: `TODO(date)`.

## Gate 0: design-partner phase (before any invite)

| # | Criterion | Evidence | Backlog | Met |
| - | --------- | -------- | ------- | --- |
| 0.1 | Cron and QStash worker routes are authenticated and signed | Unsigned request returns 401 | DP-2.1, DP-2.6 | [ ] |
| 0.2 | Queued jobs round-trip to the public app URL | A job enqueued in staging is processed | DP-2.4 | [ ] |
| 0.3 | Signup is closed to the public | Visitor sees waitlist or invite | DP-18.1 | [ ] |
| 0.4 | Terms and privacy notice published | Pages live | DP-14.1, DP-14.2 | [ ] |
| 0.5 | Onboarding runbook and a named contact exist | `docs/design-partner-onboarding.md` has no `TODO(owner)` | DP-18.2 | [ ] |

## Gate 1: reliability

| # | Criterion | Evidence | Backlog | Met |
| - | --------- | -------- | ------- | --- |
| 1.1 | Staging environment exists and deploys are repeatable | Deploy to staging from a git ref | DP-10.1 to DP-10.5 | [ ] |
| 1.2 | One-command rollback proven | Rollback rehearsed once | DP-10.3 | [ ] |
| 1.3 | Alerts page a human on redirect-path failures | Alarm fired in a drill, acknowledged | DP-11.1, DP-11.5 | [ ] |
| 1.4 | External canary resolves a real short link every minute | Canary green for 7 days | DP-11.2 | [ ] |
| 1.5 | Backups enabled and a restore drill passed, RTO and RPO recorded | Drill record | DP-12.1, DP-12.3 | [ ] |
| 1.6 | Redirect load test meets its p99 budget at target RPS | k6 report | DP-13.1 | [ ] |
| 1.7 | Analytics ingestion holds at the same rate | Ingestion test report | DP-13.2 | [ ] |
| 1.8 | Single-instance SPOF has an owner and a date, or is removed | Capacity plan | DP-13.3 | [ ] |
| 1.9 | Redirect uptime over the last 14 days of design-partner traffic | >= `TODO(threshold)` | DP-11 | [ ] |
| 1.10 | Click analytics report real country and IP-derived data (not a constant) | Spot check on staging | see `docs/data-residency.md` section 3 | [ ] |

## Gate 2: abuse controls

The short domain getting blocklisted in the first week is the failure this gate exists
to prevent.

| # | Criterion | Evidence | Backlog | Met |
| - | --------- | -------- | ------- | --- |
| 2.1 | Destination URLs are checked on link creation | Known-bad URL rejected | DP-4.1 | [ ] |
| 2.2 | Existing links are rescanned and bad ones quarantined | Rescan run, quarantine state works | DP-4.2, DP-4.3 | [ ] |
| 2.3 | Blocklists are seeded and enforced | Blocked domain rejected | DP-5.1, DP-5.5 | [ ] |
| 2.4 | Public abuse report form, review queue, abuse mailbox, audit log | Report to takedown walked end to end | DP-6.1 to DP-6.4 | [ ] |
| 2.5 | Signup rate limits and disposable-email block | Both enforced in test | DP-7.1, DP-7.2 | [ ] |
| 2.6 | New workspaces have a lower link-creation ceiling | Ceiling enforced | DP-7.3 | [ ] |
| 2.7 | Owned short domains are monitored for blocklisting, with a runbook and a spare domain | Alert and runbook exist | DP-8.1 to DP-8.3 | [ ] |

## Gate 3: quotas and plans

| # | Criterion | Evidence | Backlog | Met |
| - | --------- | -------- | ------- | --- |
| 3.1 | Tier table defined | Document | DP-9.1 | [ ] |
| 3.2 | Unlimited/enterprise schema defaults reverted | New workspace gets the default tier | DP-9.2 | [ ] |
| 3.3 | Plan gating enforced against the tier table | Limit blocks at the boundary | DP-9.3, DP-9.5 | [ ] |
| 3.4 | Quota-exceeded UX shown | Warning and block states reviewed | DP-9.4 | [ ] |
| 3.5 | Cost per 1k clicks is below the lowest tier's price floor at the quota | `docs/cost-model.md` filled | DP-17.1 | [ ] |

## Gate 4: legal and privacy

| # | Criterion | Evidence | Backlog | Met |
| - | --------- | -------- | ------- | --- |
| 4.1 | Privacy notice names where data is processed | Matches `docs/data-residency.md` section 7 after production check | DP-14.2, DP-17.2 | [ ] |
| 4.2 | Named grievance officer and contact route | Published | DP-14.3 | [ ] |
| 4.3 | Deletion and export request flow works | Test request completed | DP-14.4 | [ ] |
| 4.4 | Vendor DPAs in place for every processor | List with dates | DP-17.3 | [ ] |
| 4.5 | Counsel questions in `docs/data-residency.md` section 6 answered | Written reply | DP-14 | [ ] |

## Gate 5: product and brand

| # | Criterion | Evidence | Backlog | Met |
| - | --------- | -------- | ------- | --- |
| 5.1 | No upstream Dub branding or third-party leaks in the product or emails | Asset and email scan | DP-15.1 to DP-15.4 | [ ] |
| 5.2 | Design-partner feedback is flowing into the backlog within 7 days | Last 4 weekly reviews at 100% | DP-18.3 | [ ] |
| 5.3 | No open item that blocks a partner (severity "blocks") | Backlog view empty | DP-18.3 | [ ] |

## Opening procedure

1. Owner confirms every row above is `[x]` with evidence linked, in a PR to this file.
2. Raise capacity or quotas first if the waitlist is large; open in batches of
   `TODO(batch)` invites, not a switch flip.
3. Keep the ability to close signup again (DP-18.1 flag) and rehearse it once.
4. Watch the alarms and abuse queue daily for the first `TODO(days)` days.

## Rolling back

Re-close signup if: a short domain is blocklisted, error budget is exhausted
(`TODO(threshold)`), or abuse reports exceed `TODO(threshold)` in a day.
