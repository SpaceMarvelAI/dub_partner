# Signup abuse controls (DP-7.1, DP-7.3, DP-18.1)

## Invite-only signup (DP-18.1)
- `SIGNUP_GATING_ENABLED=true` closes public registration (OAuth + email OTP). Unset = open.
- `SIGNUP_ALLOWLIST` = comma-separated emails or `@domain.com` entries that may still register (the invite list).
- Existing accounts are never affected; only brand-new users are refused.
- Refused OAuth signups are redirected to the public `/waitlist` page (`app/app.dub.co/(auth)/waitlist`); the email OTP path surfaces `SIGNUP_CLOSED_MESSAGE` (which mentions the waitlist) but has no link yet.
- The form posts to `POST /api/waitlist` (zod-validated, 5/hour per IP via `assertRateLimit`) and stores the email in the `WaitlistEntry` table (`prisma/schema/waitlist.prisma`, unique email, idempotent). Run `prisma:push` after pulling.
- Waitlist entries are not yet viewable in the admin console; query the table directly. Opening signup = unset `SIGNUP_GATING_ENABLED`.

## Signup rate limits (DP-7.1)
- New signups: 5/hour per IP, 10/hour per email domain (generic providers exempt from the domain cap). Both fail open if Redis is down. Tune in `apps/web/lib/auth/signup-rate-limit.ts`.

## New-workspace link ceiling (DP-7.3)
- Free-plan workspaces younger than 7 days may create 100 links/day (sliding window), then get a `rate_limit_exceeded` error explaining why. Paid plans and older workspaces are exempt. Tune in `apps/web/lib/api/links/new-workspace-link-limit.ts`.
