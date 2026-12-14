import { getConfigValues } from "@/lib/edge-config/store";
import { redis } from "@/lib/upstash";
import { extractEmailDomain } from "./extract-email-domain";

type EmailDomainBlockFlags = {
  isDisposable: boolean;
  matchesBlockedTerms: boolean;
};

/**
 * Returns whether the email's domain is in Redis disposableEmailDomains
 * and/or matches the emailDomainTerms list (substring regex).
 *
 * Reads emailDomainTerms through lib/edge-config/store, not @vercel/edge-config
 * directly: EDGE_CONFIG is unset on this deployment, so the old
 * `process.env.EDGE_CONFIG ? get(...) : []` always took the empty branch and
 * matchesBlockedTerms could never be true.
 */
export async function getEmailDomainBlockFlags(
  email: string,
): Promise<EmailDomainBlockFlags> {
  const emailDomain = extractEmailDomain(email);
  if (!emailDomain) {
    return {
      isDisposable: false,
      matchesBlockedTerms: false,
    };
  }

  const [isDisposable, emailDomainTerms] = await Promise.all([
    redis.sismember("disposableEmailDomains", emailDomain),
    getConfigValues(["emailDomainTerms"]).then(
      ({ values }) => values.emailDomainTerms,
    ),
  ]);

  const blockedTerms = Array.isArray(emailDomainTerms)
    ? (emailDomainTerms as unknown[])
        .map((term) =>
          String(term)
            .trim()
            .toLowerCase()
            .replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        )
        .filter((term) => term.length > 0)
    : [];

  const matchesBlockedTerms =
    blockedTerms.length > 0
      ? new RegExp(blockedTerms.join("|")).test(emailDomain)
      : false;

  return {
    isDisposable: Boolean(isDisposable),
    matchesBlockedTerms,
  };
}
