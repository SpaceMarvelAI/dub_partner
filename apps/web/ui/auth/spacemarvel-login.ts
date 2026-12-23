import { getValidInternalRedirectPath } from "@/lib/middleware/utils/is-valid-internal-redirect";

export const SPACEMARVEL_LOGIN_PATH = "/api/auth/sso/oidc/login";

/**
 * Build the SpaceMarvel SSO entrypoint for a page.
 *
 * `returnTo` is only kept when it resolves to the same origin, and is
 * normalized to a path (never an absolute URL) so the login route's own
 * validation always receives a same-site destination.
 */
export function getSpaceMarvelLoginHref({
  returnTo,
  currentUrl,
}: {
  returnTo?: string | null;
  currentUrl: string | URL;
}): string {
  const valid = getValidInternalRedirectPath({
    redirectPath: returnTo,
    currentUrl,
  });

  if (!valid) {
    return SPACEMARVEL_LOGIN_PATH;
  }

  const url = new URL(valid, currentUrl);
  const path = `${url.pathname}${url.search}${url.hash}`;

  return `${SPACEMARVEL_LOGIN_PATH}?return_to=${encodeURIComponent(path)}`;
}

/**
 * SpaceMarvel-only mode: redirect to SSO when SPACEMARVEL_LOGIN_ONLY is on
 * AND the provider is actually configured (otherwise the user would land on
 * the login route's 404 and be locked out).
 */
export function getSpaceMarvelLoginRedirect({
  loginOnly,
  href,
}: {
  loginOnly: boolean;
  href?: string | null;
}): string | null {
  return loginOnly && href ? href : null;
}

/**
 * Middleware variant: decides from the request path alone. Used before
 * rendering so the browser gets a real HTTP 307 (a redirect thrown by the
 * page is streamed as a 200 + client-side redirect because the app layout
 * wraps children in <Suspense>).
 */
export function getSpaceMarvelLoginOnlyRedirect({
  loginOnly,
  pathname,
  returnTo,
  currentUrl,
}: {
  loginOnly: boolean;
  pathname: string;
  returnTo?: string | null;
  currentUrl: string | URL;
}): string | null {
  if (!loginOnly || (pathname !== "/login" && pathname !== "/register")) {
    return null;
  }

  return getSpaceMarvelLoginHref({ returnTo, currentUrl });
}

/**
 * Partner portal variant: its login and register pages, generic or per program,
 * go to SSO and come back to `next`, the program, or the portal home.
 */
export function getSpaceMarvelPortalLoginHref({
  pathname,
  next,
  currentUrl,
}: {
  pathname: string;
  next?: string | null;
  currentUrl: string | URL;
}): string | null {
  const match = pathname.match(/^(?:\/([^/]+))?\/(login|register)$/);

  if (!match) {
    return null;
  }

  return getSpaceMarvelLoginHref({
    returnTo: next || (match[1] ? `/programs/${match[1]}` : "/"),
    currentUrl,
  });
}
