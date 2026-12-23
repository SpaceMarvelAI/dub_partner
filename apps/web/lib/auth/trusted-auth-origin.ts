/**
 * With AUTH_TRUST_HOST, NextAuth builds callback URLs and emailed login links
 * from x-forwarded-host, which any client can set. Only the app, admin and
 * partner portal origins may ever be seen; anything else is the app.
 */
export function getTrustedAuthOrigin(requestedHost: string | null): URL {
  const origin = [
    process.env.NEXT_PUBLIC_ADMIN_DOMAIN,
    process.env.NEXT_PUBLIC_PARTNERS_DOMAIN,
  ].find((domain) => domain && new URL(domain).host === requestedHost);

  return new URL(origin || process.env.NEXTAUTH_URL!);
}
