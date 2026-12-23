import { authOptions } from "@/lib/auth";
import { getTrustedAuthOrigin } from "@/lib/auth/trusted-auth-origin";
import NextAuth from "next-auth";

const nextAuth = NextAuth(authOptions);

// The middleware pins x-forwarded-host. This refuses any request that reaches
// the handler some other way (e.g. a rewrite onto /api/auth).
function handler(req: Request, context: unknown) {
  if (process.env.AUTH_TRUST_HOST) {
    const host = req.headers.get("x-forwarded-host");

    if (host !== getTrustedAuthOrigin(host).host) {
      return new Response("Untrusted host", { status: 400 });
    }
  }

  return nextAuth(req, context);
}

export { handler as GET, handler as POST };
