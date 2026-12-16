# Staying mergeable with upstream (dubinc/dub)

Rule: customise through env/config, not by editing vendored upstream files.

## Brand layer

`packages/utils/src/constants/brand.ts` (our file, exported from `@dub/utils`) is the single place for brand
values. Every one has the upstream Dub value as default, so unset env changes nothing.

| Env var | Default | Used for |
|---|---|---|
| `NEXT_PUBLIC_BRAND_NAME` | Dub | titles, manifest, email footer |
| `NEXT_PUBLIC_BRAND_DOMAIN` | dub.co | metadataBase, support link, default mailboxes |
| `NEXT_PUBLIC_SHORT_DOMAIN` | dub.sh | `SHORT_DOMAIN` (also add to deploy/buildspec.yml and Dockerfile) |
| `NEXT_PUBLIC_SUPPORT_EMAIL` | support@BRAND_DOMAIN | email reply-to |
| `NEXT_PUBLIC_BRAND_APP_URL` | https://app.BRAND_DOMAIN | unsubscribe / footer links |
| `NEXT_PUBLIC_ASSETS_URL` | https://assets.dub.co | logos, favicons, OG image, next/image host |
| `NEXT_PUBLIC_BRAND_TAGLINE`, `_DESCRIPTION`, `_TWITTER` | Dub values | metadata |
| `EMAIL_FROM_PRIMARY`, `_NOTIFICATIONS`, `_MARKETING` | Dub senders | Resend `from` |

`NEXT_PUBLIC_*` values are inlined at build time: set them as build args.

## Assets

Upload the same layout as assets.dub.co (logo.png, logo-square.png, wordmark.png, thumbnail.jpg,
favicons/*) to your bucket and set `NEXT_PUBLIC_ASSETS_URL`.

## Known remaining hardcoded Dub references (fix only when touched, to keep diffs small)

- ~100 files still contain literal `https://assets.dub.co/...` (email templates, ui modals, nav graphics, saml provider icons).
- Email template body copy ("Welcome to Dub", dub.co help links).
- `APP_DOMAIN`, `API_DOMAIN`, `PARTNERS_DOMAIN`, hostname sets in `constants/main.ts`, and redirects in `apps/web/next.config.js`.
- `workspace.prisma` is edited in place (see DP-16.2 follow-up).

## Merge tips

Our edits in upstream files are one-line substitutions of a literal with a `brand.ts` constant, so conflicts
resolve by re-applying the substitution.
