# Signup abuse controls (DP-7.1, DP-7.3, DP-18.1)

## Invite-only signup (DP-18.1)
- `SIGNUP_GATING_ENABLED=true` closes public registration (OAuth + email OTP). Unset = open.
- `SIGNUP_ALLOWLIST` = comma-separated emails or `@domain.com` entries that may still register (the invite list).
- Existing accounts are never affected; only brand-new users are refused.
- Decision taken: the gate returns an error / sign-in refusal. A waitlist form on the login page is NOT built; needs a product decision (where waitlist emails go). Until then point visitors at the invite flow.

## Signup rate limits (DP-7.1)
- New signups: 5/hour per IP, 10/hour per email domain (generic providers exempt from the domain cap). Both fail open if Redis is down. Tune in `apps/web/lib/auth/signup-rate-limit.ts`.

## New-workspace link ceiling (DP-7.3)
- Free-plan workspaces younger than 7 days may create 100 links/day (sliding window), then get a `rate_limit_exceeded` error explaining why. Paid plans and older workspaces are exempt. Tune in `apps/web/lib/api/links/new-workspace-link-limit.ts`.
