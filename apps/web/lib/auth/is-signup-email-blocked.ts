import { getEmailDomainBlockFlags } from "@/lib/email/get-email-domain-block-flags";
import { prisma } from "@/lib/prisma";

/**
 * DP-7.2 — whether a BRAND-NEW signup on this address should be refused
 * because its domain is disposable or matches a blocked term.
 *
 * The OTP signup path already does this (lib/actions/send-otp.ts), but OAuth
 * did not: lib/auth/options.ts returned true for any Google or GitHub user it
 * had never seen before, so a throwaway domain walked straight in through the
 * provider it is easiest to automate.
 *
 * Only call this when the user does NOT already exist. An existing account
 * whose domain has since been added to the disposable list must keep working;
 * locking people out of accounts they already have is not what this control is
 * for.
 *
 * Fails OPEN. This is an abuse control, not an authentication control: if Redis
 * or the config store is unreachable, refusing every OAuth signup is a far
 * worse outcome than letting a throwaway domain through until it recovers.
 */
export async function isSignupEmailBlocked(email: string): Promise<boolean> {
  try {
    const { isDisposable, matchesBlockedTerms } =
      await getEmailDomainBlockFlags(email);

    if (!isDisposable && !matchesBlockedTerms) {
      return false;
    }

    // Same escape hatch the OTP path applies: someone who already holds a
    // partner account or a pending program application on this address is an
    // existing relationship, not a new signup, whatever their domain.
    const [partnerAccount, existingApplication] = await Promise.all([
      prisma.partner.findUnique({
        where: { email },
        select: { id: true },
      }),
      prisma.programApplication.findFirst({
        where: { email },
        select: { id: true },
      }),
    ]);

    return !partnerAccount && !existingApplication;
  } catch (error) {
    console.error(
      "[isSignupEmailBlocked] block-flag lookup failed, allowing signup:",
      error,
    );
    return false;
  }
}
