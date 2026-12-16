# Plan tiers and quotas (DP-9.1)

Single source of truth: `PLANS` in `packages/utils/src/constants/pricing/pricing-plans.tsx`.
Gating code reads it via `getPlanDetails()`; the Prisma defaults in
`apps/web/prisma/schema/workspace.prisma` mirror the **Free** row only.

DECISION (default, not yet commercially approved): we keep the upstream numbers
unchanged. Change them in `PLANS` only (plus the Free defaults in the schema).
Billing is out of scope; paid rows are reachable only by setting `plan` manually
until Stripe is wired.

| Plan (tier 1)   | links   | clicks/mo | domains | seats | partners | payouts/mo |
| --------------- | ------- | --------- | ------- | ----- | -------- | ---------- |
| Free            | 25      | 1,000     | 3       | 1     | 0        | 0          |
| Pro             | 1,000   | 50,000    | 10      | 3     | 0        | 0          |
| Business        | 10,000  | 250,000   | 100     | 10    | 500      | $2,500     |
| Advanced        | 50,000  | 1,000,000 | 250     | 20    | unlimited| $15,000    |
| Enterprise      | 500,000 | 5,000,000 | 250     | 30    | unlimited| unlimited  |

Higher tiers (Pro 2, Business 2, Advanced 2-3) raise links/clicks only; see `tiers` in `PLANS`.

## Enforcement
- Workspace creation sets `plan: "free"` and inherits the schema defaults (Free limits).
- Existing workspaces keep their stored limits; `prisma db push` changing a default does not rewrite rows.
