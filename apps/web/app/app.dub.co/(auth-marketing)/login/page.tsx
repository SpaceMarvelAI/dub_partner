import { authOptions } from "@/lib/auth/options";
import { AuthAlternativeBanner } from "@/ui/auth/auth-alternative-banner";
import LoginForm from "@/ui/auth/login/login-form";
import {
  getSpaceMarvelLoginHref,
  getSpaceMarvelLoginRedirect,
} from "@/ui/auth/spacemarvel-login";
import { AuthLayout } from "@/ui/layout/auth-layout";
import {
  ADMIN_HOSTNAMES,
  APP_DOMAIN,
  BRAND_PARTNERS_URL,
  constructMetadata,
} from "@dub/utils";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";

export const metadata = constructMetadata({
  title: "Sign in to SpaceMarvel",
  canonicalUrl: `${APP_DOMAIN}/login`,
});

// Reads runtime env (SPACEMARVEL_LOGIN_ONLY) and search params, so it must
// never be served from a static shell - a redirect has to be a real HTTP 307.
export const dynamic = "force-dynamic";

const first = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const returnTo = first(params.next) ?? first(params.callbackUrl);

  // The admin console re-exports this page. Without AUTH_TRUST_HOST, SSO returns
  // to NEXTAUTH_URL and the per-host session never reaches the admin host.
  const ssoCannotReturnHere =
    !process.env.AUTH_TRUST_HOST &&
    ADMIN_HOSTNAMES.has((await headers()).get("host") ?? "");

  // Same provider list NextAuth exposes at /api/auth/providers.
  const spaceMarvelEnabled =
    !ssoCannotReturnHere &&
    authOptions.providers.some((provider) => provider.id === "spacemarvel");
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
      <div className="w-full max-w-sm">
        <h3 className="text-center text-xl font-semibold">
          Log in to your SpaceMarvel account
        </h3>
        <div className="mt-8">
          <LoginForm spaceMarvelHref={spaceMarvelHref} />
        </div>
        <p className="mt-6 text-center text-sm font-medium text-neutral-500">
          Don't have an account?&nbsp;
          <Link
            href="register"
            className="font-semibold text-neutral-700 transition-colors hover:text-neutral-900"
          >
            Sign up
          </Link>
        </p>

        <div className="mt-12 w-full">
          <AuthAlternativeBanner
            text="Looking for your SpaceMarvel partner account?"
            cta="Log in to the partner portal"
            href={`${BRAND_PARTNERS_URL}/login`}
          />
        </div>
      </div>
    </AuthLayout>
  );
}
