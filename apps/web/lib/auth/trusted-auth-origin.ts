/**
 * With AUTH_TRUST_HOST, NextAuth builds callback URLs and emailed login links
 * from x-forwarded-host, which any client can set. These are the only two
 * origins it may ever see; everything else is the app.
 */
export function getTrustedAuthOrigin(requestedHost: string | null): URL {
  const admin = process.env.NEXT_PUBLIC_ADMIN_DOMAIN;

  if (admin && new URL(admin).host === requestedHost) {
    return new URL(admin);
  }

  return new URL(process.env.NEXTAUTH_URL!);
}
