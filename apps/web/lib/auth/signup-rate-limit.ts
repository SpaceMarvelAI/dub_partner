import { getIP } from "@/lib/api/utils/get-ip";
import { extractEmailDomain } from "@/lib/email/extract-email-domain";
import { isGenericEmail } from "@/lib/email/is-generic-email";
import { assertRateLimit } from "@/lib/upstash/assert-rate-limit";
import type { RatelimitPolicy } from "@/lib/upstash/ratelimit-policies";

// DP-7.1 — bulk-signup throttles. Generous enough that a real person (or an
// office onboarding a team on one domain/IP) never hits them.
export const SIGNUP_IP_POLICY: RatelimitPolicy = {
  attempts: 5,
  window: "1 h",
  keyPrefix: "rl:auth:signup:ip",
};

export const SIGNUP_DOMAIN_POLICY: RatelimitPolicy = {
  attempts: 10,
  window: "1 h",
  keyPrefix: "rl:auth:signup:domain",
};

/**
 * Throws rate_limit_exceeded if too many NEW signups came from this IP, or from
 * this email domain (generic providers like gmail.com are exempt from the
 * domain cap, they are shared by millions). Call only for brand-new signups.
 */
export async function assertSignupRateLimit(email: string) {
  await assertRateLimit({ policy: SIGNUP_IP_POLICY, identifier: await getIP() });

  if (!isGenericEmail(email)) {
    await assertRateLimit({
      policy: SIGNUP_DOMAIN_POLICY,
      identifier: extractEmailDomain(email) ?? email,
    });
  }
}

/**
 * Same as above but returns false on limit (and logs), and fails OPEN on any
 * other error — this is an abuse control, not an auth control.
 */
export async function isSignupRateLimited(email: string): Promise<boolean> {
  try {
    await assertSignupRateLimit(email);
    return false;
  } catch (error: any) {
    if (error?.code === "rate_limit_exceeded") {
      console.warn("[signup-rate-limit] throttled signup", {
        domain: extractEmailDomain(email),
      });
      return true;
    }
    console.error("[signup-rate-limit] check failed, allowing signup:", error);
    return false;
  }
}
