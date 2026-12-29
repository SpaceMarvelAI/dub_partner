# SpaceMarvel SSO (OIDC) for dub_partner

Phase 1: **login only**. This adds "Sign in with SpaceMarvel" as a NextAuth
provider backed by the SpaceMarvel dashboard's OIDC endpoints. It does **not**
use the legacy dashboard `sso.py` token endpoint.

## How it works

```
Browser ──▶ /api/auth/sso/oidc/login?return_to=/
              │  (redirect)
              ▼
            /api/auth/signin/spacemarvel
              │  NextAuth sets state + PKCE cookies, redirects
              ▼
     SpaceMarvel dashboard /o/authorize/
              │  reuses the dashboard session cookie
              │  (prod: shared on .spacemarvel.ai)
              ▼
            /api/auth/callback/spacemarvel
              │  NextAuth exchanges the code (PKCE + client secret),
              │  verifies the ID token against the dashboard JWKS,
              │  links/creates the Dub user by email
              ▼
            NextAuth session cookie ──▶ app
```

Cookies involved:

- **Dashboard session cookie** (owned by the dashboard, shared across
  `.spacemarvel.ai` in production) - makes the round-trip seamless.
- **NextAuth flow cookies** (`next-auth.state`, PKCE verifier, callback URL) -
  short-lived, httpOnly, set by NextAuth during the redirect.
- **NextAuth session cookie** (`next-auth.session-token` or
  `__Secure-next-auth.session-token`) - the app's own session, httpOnly,
  SameSite=Lax.

No tokens are put in the URL.

Deployment note: NextAuth's session cookie is host-only unless a cookie domain
is configured (the existing config only sets `.dub.co` on Vercel). Keep the app
and its API on the same host, or configure a shared cookie domain separately.

## Dashboard-side client registration

The dashboard ships a management command for this exact app
(`spacemarvel_dashboard/rbac/management/commands/register_dub_affiliate_client.py`).
Run it in the dashboard environment:

```sh
# Production
python manage.py register_dub_affiliate_client \
  --redirect-uri https://affiliate.spacemarvel.ai/api/auth/callback/spacemarvel \
  --app-name dub_affiliate \
  --post-logout-redirect-uri https://affiliate.spacemarvel.ai/login

# Local development (separate client so the prod secret never lands on a laptop)
python manage.py register_dub_affiliate_client \
  --redirect-uri http://localhost:8888/api/auth/callback/spacemarvel \
  --app-name dub_affiliate_dev
```

It registers a confidential authorization-code client with RS256, PKCE
required, and no consent screen for first-party products. It prints
`client_id` / `client_secret` **once** - copy them into this app's env. Re-running
it only updates redirect URIs and never re-prints the secret.

The redirect URI must be exactly `<app origin>/api/auth/callback/spacemarvel` -
that is NextAuth's callback path for the provider id `spacemarvel`.

## Admin console

The admin host has its own session cookie, so sign-in has to return there.

1. Register `<admin origin>/api/auth/callback/spacemarvel` on the same client,
   next to the app one. The register command replaces the list, so pass both.
2. Set `AUTH_TRUST_HOST=true`. NextAuth then builds its URLs from the request
   host, which the middleware pins to the admin origin or `NEXTAUTH_URL`, never
   to anything the client sends.

Without `AUTH_TRUST_HOST` the admin login page keeps the normal login form.

## Partner portal

With `SPACEMARVEL_LOGIN_ONLY=true` and `AUTH_TRUST_HOST=true`, the portal's
login and register pages go to SSO too. Register
`<portal origin>/api/auth/callback/spacemarvel` on the client **before**
deploying, or affiliates cannot sign in. Every affiliate then needs a SpaceMarvel
account with the same email as their partner account.

## Environment variables

| Variable                         | Required | Notes                                                                |
| -------------------------------- | -------- | -------------------------------------------------------------------- |
| `SPACEMARVEL_OIDC_ISSUER`        | yes      | Dashboard OIDC issuer, e.g. `https://dashboard-api.spacemarvel.ai/o` |
| `SPACEMARVEL_OIDC_CLIENT_ID`     | yes      | OIDC client id                                                       |
| `SPACEMARVEL_OIDC_CLIENT_SECRET` | yes      | OIDC client secret (server-only)                                     |
| `SPACEMARVEL_OIDC_WELL_KNOWN`    | no       | Discovery URL override if the issuer's discovery path differs        |
| `SPACEMARVEL_OIDC_SCOPES`        | no       | Defaults to `openid profile email`                                   |

When the required variables are unset the provider is simply not registered, so
existing deployments are unaffected.

The issuer is `<dashboard base>/o`. The dashboard serves discovery at
`<issuer>/.well-known/openid-configuration`, JWKS at
`<issuer>/.well-known/jwks.json`, and the authorize/token/userinfo/logout
endpoints under the same issuer.

## Endpoints the frontend can use

- `GET /api/auth/sso/oidc/login?return_to=<same-origin path>` - starts login.
- `GET /api/auth/session` - NextAuth session (existing).
- `POST /api/auth/signout` - NextAuth sign-out (existing).

`return_to` is validated as a same-origin path; absolute and
protocol-relative URLs fall back to `/`.

## Testing without the final UI

1. Set the three env vars.
2. Visit `http://localhost:8888/api/auth/sso/oidc/login?return_to=/`.
3. Complete the dashboard login.
4. You should land back in the app with a NextAuth session cookie.

## Out of scope for phase 1 (follow-ups)

- Mapping a SpaceMarvel organization/workspace claim to a Dub workspace
  (`Project`) and auto-provisioning membership. New SSO users currently go
  through the existing onboarding flow.
- Syncing plan/subscription state from the dashboard.
- Removing or replacing the app's other login methods.

## Single logout and dashboard tokens

- Each signed-in device has one `SpaceMarvelSession` row, keyed by the
  dashboard's `sid`. The row also holds that device's own dashboard tokens.
- Logging out of Dub calls the dashboard with that device's token (refreshed
  once if it has expired), then revokes only that device's tokens. The user's
  other devices stay signed in and can still log out everywhere later.
- Code that only knows the user (webhooks, billing) uses the newest device
  whose tokens still work.
- The `Account` row holds tokens only for logins without a `sid`, and for
  logins made before tokens were stored per device.
- Release order: run `pnpm prisma:push` first (it adds three nullable columns
  to `SpaceMarvelSession`), then deploy the code.

## Security notes

- The client secret is read server-side only and never sent to the browser.
- PKCE, state and nonce are enforced (`checks: ["pkce", "state", "nonce"]`).
- The dashboard `sub` is stored as the provider account id. The first SSO login
  may link to an existing local user by email
  (`allowDangerousEmailAccountLinking`) because the dashboard has already
  verified that address; later logins match by `sub`.
- The provider does not bypass the app's blacklist or lock checks.
