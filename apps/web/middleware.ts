import { logger } from "@/lib/axiom/server";
import { transformMiddlewareRequest } from "@axiomhq/nextjs";
import {
  ADMIN_HOSTNAMES,
  API_HOSTNAMES,
  DEFAULT_REDIRECTS,
  isValidUrl,
} from "@dub/utils";
import { isAppHostname, PARTNERS_HOSTNAMES } from "@dub/utils/src/constants";
import { NextFetchEvent, NextRequest, NextResponse } from "next/server";
import { getTrustedAuthOrigin } from "./lib/auth/trusted-auth-origin";
import { AdminMiddleware } from "./lib/middleware/admin";
import { ApiMiddleware } from "./lib/middleware/api";
import { AppMiddleware } from "./lib/middleware/app";
import { CreateLinkMiddleware } from "./lib/middleware/create-link";
import { LinkMiddleware } from "./lib/middleware/link";
import { PartnersMiddleware } from "./lib/middleware/partners";
import { parse } from "./lib/middleware/utils/parse";
import { supportedWellKnownFiles } from "./lib/well-known";
import { getSpaceMarvelLoginOnlyRedirect } from "./ui/auth/spacemarvel-login";

export const config = {
  runtime: "nodejs",
  matcher: [
    /*
     * Match all paths except for:
     * 1. /api/ routes
     * 2. /_next/ (Next.js internals)
     * 3. /_proxy/ (proxies for third-party services)
     * 4. /_brand/ (logo files in public/, loaded by email clients without a session)
     * 5. Metadata files: favicon.ico, sitemap.xml, robots.txt, manifest.webmanifest
     */
    "/((?!api/|_next/|_proxy/|_brand/|favicon.ico|sitemap.xml|robots.txt|manifest.webmanifest).*)",
    // only to pin the host NextAuth sees, see getTrustedAuthOrigin
    "/api/auth/:path*",
  ],
};

export default async function middleware(req: NextRequest, ev: NextFetchEvent) {
  if (req.nextUrl.pathname.startsWith("/api/auth/")) {
    if (!process.env.AUTH_TRUST_HOST) {
      return NextResponse.next();
    }

    const origin = getTrustedAuthOrigin(
      req.headers.get("x-forwarded-host") ?? req.headers.get("host"),
    );
    const headers = new Headers(req.headers);
    headers.set("x-forwarded-host", origin.host);
    headers.set("x-forwarded-proto", origin.protocol.slice(0, -1));

    return NextResponse.next({ request: { headers } });
  }

  const { domain, path, key, fullKey } = parse(req);

  // Axiom logging
  logger.info(...transformMiddlewareRequest(req));
  ev.waitUntil(logger.flush());

  // for app.dub.co
  if (isAppHostname(domain)) {
    // SpaceMarvel-only mode: redirect before rendering. A redirect from the
    // page itself would be streamed as a 200 + client-side redirect because
    // app/app.dub.co/layout.tsx wraps children in <Suspense>, and the check
    // expects a real HTTP 307.
    const spaceMarvelRedirect = getSpaceMarvelLoginOnlyRedirect({
      loginOnly: process.env.SPACEMARVEL_LOGIN_ONLY === "true",
      pathname: req.nextUrl.pathname,
      returnTo:
        req.nextUrl.searchParams.get("next") ??
        req.nextUrl.searchParams.get("callbackUrl"),
      currentUrl: req.nextUrl.origin,
    });

    if (spaceMarvelRedirect) {
      return NextResponse.redirect(
        new URL(spaceMarvelRedirect, req.nextUrl.origin),
      );
    }

    return AppMiddleware(req);
  }

  // for api.dub.co
  if (API_HOSTNAMES.has(domain)) {
    return ApiMiddleware(req);
  }

  // for public stats pages (e.g. d.to/stats/try -> rewrite to [/domain]/[key]/stats)
  if (path.startsWith("/stats/")) {
    return NextResponse.rewrite(
      new URL(
        `/${domain}/${encodeURIComponent(path.replace("/stats/", ""))}/stats`,
        req.url,
      ),
    );
  }

  // for .well-known routes
  if (path.startsWith("/.well-known/")) {
    const file = path.split("/.well-known/").pop();
    if (file && supportedWellKnownFiles.includes(file)) {
      return NextResponse.rewrite(
        new URL(`/wellknown/${domain}/${file}`, req.url),
      );
    }
  }

  // default redirects for dub.sh
  if (domain === "dub.sh" && DEFAULT_REDIRECTS[key]) {
    return NextResponse.redirect(DEFAULT_REDIRECTS[key]);
  }

  if (ADMIN_HOSTNAMES.has(domain)) {
    return AdminMiddleware(req);
  }

  if (PARTNERS_HOSTNAMES.has(domain)) {
    return PartnersMiddleware(req);
  }

  if (isValidUrl(fullKey)) {
    return CreateLinkMiddleware(req);
  }

  return LinkMiddleware(req, ev);
}
