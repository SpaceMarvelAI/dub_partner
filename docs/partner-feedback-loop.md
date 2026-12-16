# Partner feedback loop and weekly review (DP-18.3)

Status: **Proposed - needs owner sign-off.** Date: 2026-12-16.

Rule: **partner feedback must be in the backlog within 7 days of being given.** A
chat thread is not a record.

## 1. Capture

Every piece of feedback, from any channel, becomes one row in the backlog the same day
it is heard, or at latest at the next weekly review.

| Field         | What to write                                                              |
| ------------- | -------------------------------------------------------------------------- |
| Source        | Partner name, channel, date, link to the message or call note              |
| Type          | Bug / usability / missing feature / pricing / abuse or safety / praise     |
| Severity      | Blocks partner / hurts partner / nice to have                              |
| Evidence      | Their words, a screenshot, a reproduction                                  |
| Backlog ref   | New `DP-` id or the existing row it duplicates                             |
| Status        | New / Triaged / Planned / Shipped / Declined (with reason)                 |

Duplicates add a count to the existing row rather than a new row. Count of distinct
partners asking is the main prioritisation signal.

Owner of capture: `TODO(owner)`. Channel for raw feedback: `TODO(channel)` (same as the
support channel in `docs/design-partner-onboarding.md`).

## 2. Weekly review (30 minutes, same slot every week)

Attendees: `TODO(attendees)`. Chair and notetaker: `TODO(owner)`.

Agenda:

1. New feedback since last week. Is every item in the backlog? Anything older than 7
   days and not logged is a miss; record it.
2. Triage each new item: type, severity, which story it belongs to.
3. Partners at risk: anyone silent for `TODO(n)` days, or blocked.
4. Shipped last week: tell the partners who asked, and tick the row.
5. Decide next week's top 3 from this feedback. Declined items get a reason.
6. Go-live criteria check: any new item that touches reliability, abuse or quotas is
   flagged against `docs/go-live-criteria.md`.

## 3. Weekly review template

Copy this block into the notes for each week.

```
Week of: YYYY-MM-DD        Attendees:
Partners active: N         Partners silent > TODO(n) days:

New feedback items: N      Logged within 7 days: N / N
  - [DP-x] partner / type / severity / one line

Triage decisions
  - DP-x -> planned / declined (reason)

Shipped and communicated to partner
  - DP-x -> told whom, when

Risks and blockers
  -

Top 3 next week
  1.
  2.
  3.

Go-live criteria touched: none / list
Actions (owner, due):
  -
```

## 4. Check-in questions for day 7 and day 30

- What did you try to do first, and did it work?
- What was the most annoying or confusing moment?
- What did you expect to find that was not there?
- Would you be upset if this went away tomorrow? Why?
- What would you pay for, and roughly what? (Record, do not promise.)

## 5. Measures to track

| Measure                                    | Target                         |
| ------------------------------------------ | ------------------------------ |
| Feedback logged within 7 days              | 100%                           |
| Items with a partner-facing reply          | `TODO(target)`                 |
| Median days from report to triage          | <= 7                           |
