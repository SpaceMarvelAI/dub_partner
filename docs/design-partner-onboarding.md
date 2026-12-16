# Design partner onboarding runbook (DP-18.2)

Status: **Proposed - needs owner sign-off.** Date: 2026-12-16.

Goal: every design partner is onboarded the same way and has a named contact, so their
feedback is comparable. Anything marked `TODO` is a fact only the owner can supply.

## Roles and channel

| Item                          | Value                                                       |
| ----------------------------- | ----------------------------------------------------------- |
| Onboarding owner (named contact) | `TODO(owner)`                                            |
| Backup contact                | `TODO(backup)`                                              |
| Support channel               | `TODO(channel)` - one shared channel per partner (Slack Connect, email alias or group chat). Pick one; do not mix |
| Support email / alias         | `TODO(email)`                                               |
| Response target               | Proposed: acknowledge within 1 working day, fix or plan within 5. `TODO(owner)` to confirm |
| Hours covered                 | `TODO(hours)` and timezone                                  |

## Gate before inviting anyone

Do not onboard until `docs/go-live-criteria.md` section "Design-partner minimum" is met.
Signup is invite-only until DP-18.1 lands; partners join by invite, not public signup.

## Steps (same for every partner)

1. **Intake.** Record: company, contact, use case, expected monthly clicks, custom domain
   wanted (yes/no), target start date, data they will send (do they track customers or
   emails). Store in `TODO(where)`.
2. **Agree expectations.** Send the terms and privacy notice (DP-14.1, DP-14.2), the
   response target above, known limits (plan quotas from DP-9.1) and that this is a
   design-partner phase. `TODO(counsel)` on any agreement wording.
3. **Create access.** Send the invite (DP-18.1 mechanism). Create the workspace on the
   agreed plan, applying the design-partner quotas.
4. **Kickoff call (30 min).** Walk the first-run path: sign in, create a link, add a
   domain (if applicable), view analytics. Note every point they stumble.
5. **Custom domain (if any).** Follow the domain runbook from DP-3.6. Confirm DNS and
   TLS before the partner announces the link anywhere.
6. **First-value check, day 3.** Ask: did they create real links and see real clicks?
   If not, find out why before day 7.
7. **Day 7 and day 30 check-ins.** Use the questions in
   `docs/partner-feedback-loop.md`. Log answers as feedback items.
8. **Offboarding.** On request or at the end of the phase: export data (DP-14.4),
   remove access, delete on request, record the date.

## Checklist to paste into each partner's tracking item

```
[ ] Intake recorded
[ ] Terms + privacy notice sent and acknowledged
[ ] Invite sent, workspace created, quotas set
[ ] Kickoff held, friction notes logged
[ ] Custom domain verified (or n/a)
[ ] Day 3 first-value check
[ ] Day 7 check-in logged
[ ] Day 30 check-in logged
[ ] Named contact told the partner the support channel
```

## Escalation

- Outage or data issue: follow the paging path from DP-11.5 and tell affected partners
  within `TODO(time)` of detection.
- Abuse report about a partner's links: DP-6.2 review queue.
- Privacy request from a partner's end user: DP-14.3 grievance contact.
