/**
 * DP-18.1 — invite-only signup gate. Set SIGNUP_GATING_ENABLED=true to close
 * public registration; unset/false (default) leaves signup open.
 *
 * Emails in SIGNUP_ALLOWLIST (comma-separated addresses or @domain.com entries)
 * may still register — that is the "invite" list. Existing users are never
 * affected: callers must only apply this to brand-new accounts.
 */
export const isSignupGatingEnabled = () =>
  process.env.SIGNUP_GATING_ENABLED === "true";

export function isEmailAllowedToSignup(email: string): boolean {
  if (!isSignupGatingEnabled()) return true;

  const e = email.trim().toLowerCase();
  const domain = e.split("@")[1];

  return (process.env.SIGNUP_ALLOWLIST ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) =>
      entry.startsWith("@") ? entry === `@${domain}` : entry === e,
    );
}

export const SIGNUP_CLOSED_MESSAGE =
  "Signups are currently invite-only. Join the waitlist or ask for an invite.";
