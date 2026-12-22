import { authOptions } from "@/lib/auth/options";
import {
  getSpaceMarvelLoginHref,
  getSpaceMarvelLoginRedirect,
} from "@/ui/auth/spacemarvel-login";
import { AuthLayout } from "@/ui/layout/auth-layout";
import { APP_DOMAIN, constructMetadata } from "@dub/utils";
import { redirect } from "next/navigation";
import RegisterPageClient from "./page-client";

export const metadata = constructMetadata({
  title: "Create your SpaceMarvel account",
  canonicalUrl: `${APP_DOMAIN}/register`,
});

// Reads runtime env (SPACEMARVEL_LOGIN_ONLY) and search params, so it must
// never be served from a static shell - a redirect has to be a real HTTP 307.
export const dynamic = "force-dynamic";

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const returnTo = first(params.next) ?? first(params.callbackUrl);

  // Same provider list NextAuth exposes at /api/auth/providers.
  const spaceMarvelEnabled = authOptions.providers.some(
    (provider) => provider.id === "spacemarvel",
  );
  const spaceMarvelHref = spaceMarvelEnabled
    ? getSpaceMarvelLoginHref({
        returnTo,
        currentUrl: process.env.NEXTAUTH_URL || APP_DOMAIN,
      })
    : undefined;

  const redirectHref = getSpaceMarvelLoginRedirect({
    loginOnly: process.env.SPACEMARVEL_LOGIN_ONLY === "true",
    href: spaceMarvelHref,
  });

  if (redirectHref) {
    redirect(redirectHref);
  }

  return (
    <AuthLayout showTerms="app">
      <RegisterPageClient spaceMarvelHref={spaceMarvelHref} />
    </AuthLayout>
  );
}
