# Upstream: dubinc/dub

This fork tracks [dubinc/dub](https://github.com/dubinc/dub). This file records the
fork point and how to measure drift. (DP-16.1)

The merge cadence and the disposition of each conflict-prone file are settled below
(DP-16.3). One thing is deliberately left open: the named owner, marked `TODO(owner)`.

## Remotes

```
origin     https://github.com/SpaceMarvelAI/dub_partner.git   (fetch + push)
upstream   https://github.com/dubinc/dub.git                  (fetch only)
```

`upstream` is configured fetch-only — its push URL is set to the non-URL
`DISABLED_PUSH_TO_UPSTREAM` so an accidental `git push upstream` fails immediately
rather than opening a pull request against Dub.

To reproduce on a fresh clone:

```sh
git remote add upstream https://github.com/dubinc/dub.git
git remote set-url --push upstream DISABLED_PUSH_TO_UPSTREAM
git fetch upstream --no-tags main
```

## Fork point

|                 |                                            |
| --------------- | ------------------------------------------ |
| Commit          | `228c5f2d0d9fe58f614a1e28a91bf972b13ab539` |
| Date            | 2026-09-14                                 |
| Author          | Steven Tey                                 |
| Subject         | improve partner link dropdown              |
| Upstream branch | `main`                                     |

This is the merge base of our work and `upstream/main`, not a commit we chose: it is
what `git merge-base HEAD upstream/main` returns. It is recorded here so that drift can
still be measured if the branch is ever rebased or the history is rewritten, which would
move the computed merge base.

## Drift at the time of recording

Measured 2026-12-15, with `HEAD` at `feat/productionization-p0`:

|                                       | Count  |
| ------------------------------------- | ------ |
| Our commits since the fork point      | 34     |
| Upstream commits since the fork point | 1,653  |
| Files we changed                      | 66     |
| Files upstream changed                | 2,888  |
| **Files both sides changed**          | **26** |

Three months of upstream work is unmerged. The 26 files below are the cost of the next
merge — every one is a file we edited in place that upstream has also moved.

To recompute at any time:

```sh
git fetch upstream --no-tags main
git rev-list --left-right --count HEAD...upstream/main    # ours <tab> theirs
comm -12 \
  <(git diff --name-only "$(git merge-base HEAD upstream/main)"..HEAD | sort) \
  <(git diff --name-only "$(git merge-base HEAD upstream/main)"..upstream/main | sort)
```

## Files changed on both sides

```
.gitignore
apps/web/.env.example
apps/web/app/app.dub.co/(dashboard)/[slug]/(ee)/program/partners/partners-table.tsx
apps/web/app/app.dub.co/(dashboard)/[slug]/links/[...link]/page-client.tsx
apps/web/app/layout.tsx
apps/web/lib/api/links/process-link.ts
apps/web/lib/api/partner-profile/get-partner-for-program.ts
apps/web/lib/api/partners/create-and-enroll-partner.ts
apps/web/lib/auth/options.ts
apps/web/lib/edge-config/get-partner-feature-flags.ts
apps/web/lib/edge-config/is-blacklisted-domain.ts
apps/web/lib/edge-config/update.ts
apps/web/lib/fetchers/get-program-slugs.ts
apps/web/lib/middleware/utils/get-default-partner.ts
apps/web/lib/middleware/workspaces.ts
apps/web/lib/storage.ts
apps/web/lib/stripe/index.ts
apps/web/lib/upstash/vector.ts
apps/web/lib/zod/schemas/programs.ts
apps/web/prisma/schema/program.prisma
apps/web/prisma/schema/workspace.prisma
apps/web/ui/modals/link-builder/index.tsx
apps/web/ui/partners/partner-info-cards.tsx
apps/web/ui/program-marketplace/utils/default-exports.ts
apps/web/vercel.json
packages/utils/src/constants/main.ts
```

Two of these carry most of the risk and are already named elsewhere in the backlog:

- `packages/utils/src/constants/main.ts` — the hostname and domain constants, edited in
  place by DP-1.1 and DP-1.2. DP-16.2 moves this to env-driven config, which is what
  makes it merge cleanly.
- `apps/web/prisma/schema/workspace.prisma` — the plan and quota defaults opened up for
  self-hosting. DP-9.2 reverts them.

`apps/web/vercel.json` will keep conflicting until the cron schedules live in
EventBridge (DP-2.2) rather than in a file only Vercel reads.

---

# Merge cadence and per-file disposition (DP-16.3)

## The finding that sets the strategy

**Upstream has deleted the entire partner / affiliate platform.** It is not a
refactor and not a move — there is no file of those names anywhere in
`upstream/main`.

|                     | Commit                                                                            |
| ------------------- | --------------------------------------------------------------------------------- |
| Commit              | `751c363fa0ef21aded685a63570a5e5744815efc`                                        |
| Subject             | Simplify Dub (#4783)                                                              |
| Date                | 2026-10-26, six weeks after our fork point                                        |
| Scale               | 2,977 files changed, 1,686 insertions, **373,626 deletions**, 2,546 files deleted |
| In `upstream/main`? | Yes — it is an ancestor of the current tip                                        |

Measured across the two trees:

| Paths matching `partner`/`program` | `HEAD` | `upstream/main` |
| ---------------------------------- | ------ | --------------- |
| Files                              | 1,140  | **0**           |
| `(ee)` paths                       | 979    | 227             |
| `prisma/schema/*.prisma`           | 37     | 18              |

`program.prisma` and the rest of the partner schema are gone upstream.

**Consequence: `git merge upstream/main` must never be run on this repo.** It would
delete the partner portal, the program model and the payout engine — which is to say,
the product. Ten of the twenty-six files flagged as conflict-prone are not merge
conflicts at all; they are modify/delete conflicts where our edits have nowhere to land.

This also reframes DP-16 itself. We are no longer a fork that tracks upstream. We are a
hard fork of a feature set upstream has abandoned, and the question is no longer "how do
we merge cheaply" but "how do we keep harvesting upstream's fixes to the parts we still
share".

## Cadence

Owner: `TODO(owner)` — DP-16.3 is not closed until a name is here.

1. **Never merge `upstream/main` wholesale.** No `git merge`, no `git rebase` onto it.
   The 1,653-commit gap is not a backlog to burn down; most of it is the removal of our
   own product and the churn that followed it.
2. **Monthly, cherry-pick only.** Review upstream commits that touch the sixteen files
   we still share (listed below) plus `packages/*`. Cherry-pick security and correctness
   fixes. Ignore everything else.
   ```sh
   git fetch upstream --no-tags main
   git log --oneline 228c5f2d0d..upstream/main -- $(cat docs/upstream-shared-files.txt)
   ```
3. **Refresh the drift table** in this file at the same time, with the commands above.
4. **Re-read this finding before any large upstream operation.** If someone proposes
   "catching up with upstream", the answer is in the table above.

### Schedule and owners

Names are not filled in: the backlog does not say who they are. Status: **Proposed -
needs owner sign-off.**

| Duty                                                                  | When                                | Owner         |
| --------------------------------------------------------------------- | ----------------------------------- | ------------- |
| Fetch upstream, review the shared-file commit queue (step 2)          | First working day of each month     | `TODO(owner)` |
| Cherry-pick security and correctness fixes, open a PR                 | Same week, within 5 working days    | `TODO(owner)` |
| Refresh the drift table and `upstream-shared-files.txt`               | Same session as the review          | `TODO(owner)` |
| Out-of-band review when a security advisory is published for Dub      | Within 2 working days of hearing it | `TODO(owner)` |
| Backup for all of the above                                           | n/a                                 | `TODO(backup)` |

A monthly pass is done when the queue is empty or each skipped commit has a one-line
reason in the PR description. Check the Group 3 and Group 4 files first
(`lib/auth/options.ts` and `lib/storage.ts` conflict most).

## Disposition of the 26 both-sides files

### Group 1 — our product, deleted upstream (10 files)

Ours always wins. Never accept the deletion. These will appear as modify/delete
conflicts in any cherry-pick that strays near them, which is itself the signal that the
cherry-pick is too broad.

```
apps/web/app/app.dub.co/(dashboard)/[slug]/(ee)/program/partners/partners-table.tsx
apps/web/lib/api/partner-profile/get-partner-for-program.ts
apps/web/lib/api/partners/create-and-enroll-partner.ts
apps/web/lib/edge-config/get-partner-feature-flags.ts
apps/web/lib/fetchers/get-program-slugs.ts
apps/web/lib/middleware/utils/get-default-partner.ts
apps/web/lib/zod/schemas/programs.ts
apps/web/prisma/schema/program.prisma
apps/web/ui/partners/partner-info-cards.tsx
apps/web/ui/program-marketplace/utils/default-exports.ts
```

### Group 2 — ours wins, trivial to re-apply (7 files)

Small, self-contained edits. If a cherry-pick conflicts here, take theirs and re-apply
ours by hand; it is a one-line job each time.

| File                                                                         | Our change                                                          | Why                                                                                                     |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `.gitignore`                                                                 | `+.gstack/`                                                         | Append-only; conflicts are cosmetic                                                                     |
| `apps/web/app/layout.tsx`                                                    | `<body suppressHydrationWarning>`                                   | One attribute                                                                                           |
| `apps/web/lib/stripe/index.ts`                                               | `\|\| "sk_test_placeholder"` fallback                               | Lets the app boot without Stripe configured                                                             |
| `apps/web/lib/upstash/vector.ts`                                             | placeholder URL and token                                           | Same reason                                                                                             |
| `apps/web/app/app.dub.co/(dashboard)/[slug]/links/[...link]/page-client.tsx` | renders `<LinkBuilderReferralCode />`                               | Call site for a component that is ours only                                                             |
| `apps/web/ui/modals/link-builder/index.tsx`                                  | renders `<LinkBuilderReferralCode />`                               | Second call site for the same component                                                                 |
| `apps/web/scripts/misc/trigger-sync-embeddings.ts`                           | publish target changed from `app.dub.co` to `APP_DOMAIN_WITH_NGROK` | DP-2.4. One line. Upstream has no reason to stop hardcoding its own host, so expect this one every time |

The two Stripe and Upstash fallbacks are a smell, not a feature: they trade a loud boot
failure for a silent misconfiguration. Fold them into a single startup env check under
DP-16.2 rather than carrying them forever.

### Group 3 — genuine manual merge (8 files)

Ours is substantive and upstream is still active in the same file. Read both sides.

| File                                                | Our change                            | Backlog                                    |
| --------------------------------------------------- | ------------------------------------- | ------------------------------------------ |
| `apps/web/.env.example`                             | +32 lines of our env vars             | Union-merge; ours documents our deployment |
| `apps/web/lib/api/links/process-link.ts`            | Safe Browsing hook, 10 lines          | DP-4.1                                     |
| `apps/web/lib/auth/options.ts`                      | +48 lines                             | DP-7.1 and DP-18.1 will touch it again     |
| `apps/web/lib/edge-config/is-blacklisted-domain.ts` | Redis-backed store                    | DP-5.1                                     |
| `apps/web/lib/edge-config/update.ts`                | Redis-backed store                    | DP-5.1                                     |
| `apps/web/lib/middleware/workspaces.ts`             | +30 lines                             | —                                          |
| `apps/web/lib/storage.ts`                           | `STORAGE_REGION` override for real S3 | Upstream changed 136 lines here            |
| `apps/web/prisma/schema/workspace.prisma`           | opened-up plan and quota defaults     | DP-9.2 reverts ours                        |

`lib/storage.ts` is the template for the rest: a one-line env-driven override with a
comment explaining why, which merges cleanly against a heavily-changed upstream file.

### Group 4 — should stop conflicting (2 files)

Both are scheduled to be fixed by other backlog items. Until then they conflict on
every pass.

| File                                   | Our change                                    | Fixed by                                                               |
| -------------------------------------- | --------------------------------------------- | ---------------------------------------------------------------------- |
| `packages/utils/src/constants/main.ts` | hostname and domain constants edited in place | DP-16.2 — move to env/config                                           |
| `apps/web/vercel.json`                 | removed the PlanetScale backup cron           | DP-2.2 — schedules move to EventBridge; upstream still ships this file |

## The sixteen files we still share

Written to `docs/upstream-shared-files.txt` so the cherry-pick command above can read
it. These are the only paths where upstream work can still apply to us.

Measured 2026-12-15, this is what the cadence buys:

|                                          | Commits to review |
| ---------------------------------------- | ----------------- |
| `228c5f2d0d..upstream/main` (everything) | 1,653             |
| Restricted to the sixteen shared files   | **47**            |

Forty-seven commits is a reviewable monthly queue. Sixteen hundred is not, and most of
it is the removal of our own product.

---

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
| `NEXT_PUBLIC_BRAND_PARTNERS_URL` | https://partners.BRAND_DOMAIN | partner-facing email links (DP-15.3) |
| `NEXT_PUBLIC_ASSETS_URL` | https://assets.dub.co | logos, favicons, OG image, next/image host |
| `NEXT_PUBLIC_BRAND_LOGO_URL` | unset (built-in SVG) | image URL rendered by `Logo`/`Wordmark` in `@dub/ui` with alt `BRAND_NAME` (DP-15.4) |
| `NEXT_PUBLIC_BRAND_FAVICON_URL` | unset (`ASSETS_BASE_URL/favicons/*`) | single icon used by `constructMetadata` (DP-15.4) |
| `NEXT_PUBLIC_BRAND_TAGLINE`, `_DESCRIPTION`, `_TWITTER` | Dub values | metadata |
| `EMAIL_FROM_PRIMARY`, `_NOTIFICATIONS`, `_MARKETING` | Dub senders | Resend `from` |

`NEXT_PUBLIC_*` values are inlined at build time: set them as build args.

## Custom domains on AWS

See `docs/adr/0001-custom-domains-on-aws.md` and `docs/runbooks/custom-domains-cloudfront.md`.

| Env var | Default | Used for |
|---|---|---|
| `CUSTOM_DOMAIN_PROVIDER` | vercel | `vercel` or `cloudfront` (server) |
| `CLOUDFRONT_MULTI_TENANT_DISTRIBUTION_ID` | unset | tenant parent distribution |
| `CLOUDFRONT_CONNECTION_GROUP_ID` | unset | connection group for tenants |
| `CLOUDFRONT_ROUTING_ENDPOINT` | unset | `xxxx.cloudfront.net` customers CNAME to |
| `NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET` | cname.dub.co | CNAME shown to customers (build arg) |
| `NEXT_PUBLIC_CUSTOM_DOMAIN_A_RECORD` | 76.76.21.21 | A record shown to customers (build arg) |

## Assets

Upload the same layout as assets.dub.co (logo.png, logo-square.png, wordmark.png, thumbnail.jpg,
favicons/*) to your bucket and set `NEXT_PUBLIC_ASSETS_URL`. All ~215 former `https://assets.dub.co` literals now use `ASSETS_BASE_URL` (DP-15.1).

Vercel-env app/api/partners/admin hosts in `main.ts` derive from `NEXT_PUBLIC_BRAND_DOMAIN` (DP-15.2); the existing `NEXT_PUBLIC_APP_DOMAIN`, `_ADMIN_DOMAIN`, `_PARTNERS_DOMAIN`, `_API_DOMAIN` overrides still apply. Email templates (except `broadcasts/`, which are Dub product announcements, and `ship.dub.co` changelog links) use `BRAND_NAME`, `BRAND_APP_URL`, `BRAND_PARTNERS_URL`, `BRAND_DOMAIN`.

## Dub broadcast email templates (DP-15.3)

`packages/email/src/templates/broadcasts/` (13 files) is Dub's own marketing content (product updates, launch week, wrapped, startup program, etc.). It is intentionally left unbranded to avoid merge conflicts, and must never be sent to our customers.

No app code path sends them automatically. The only references outside the folder:

- `apps/web/scripts/send-batch-emails.ts` (a manual one-off that would have emailed our customers Dub's announcement) was deleted on our side so it cannot be run by accident. Expect a modify/delete conflict if upstream touches it; keep it deleted.
- `apps/web/lib/email/email-templates-map.ts` no longer registers `DubStartupProgramAnnouncement` or `DubProductUpdateSummer26`, so `/api/cron/send-batch-email` cannot send any Dub broadcast. This file is a both-sides conflict point on upstream merges; re-remove those two entries if they come back. The 13 templates under `packages/email/src/templates/broadcasts/` are left in place and unused.

If we ever ship our own broadcasts, write new templates using `BRAND_*` constants rather than editing these.

## Known remaining hardcoded Dub references (fix only when touched, to keep diffs small)

- ~100 files still contain literal `https://assets.dub.co/...` (email templates, ui modals, nav graphics, saml provider icons).
- Email template body copy ("Welcome to Dub", dub.co help links).
- DP-15.4 done: page titles, manifest, OG image, favicon and logo go through `BRAND_*`/`ASSETS_BASE_URL`; admin console titles/copy use `BRAND_NAME`. Not done: static `apple-touch-icon` for the manifest uses assets layout only (no separate env), and "Dub Marketplace" labels are left as the upstream product name.
- DP-16.2 done: `main.ts` hostname sets and domain constants derive from `BRAND_DOMAIN`, `BRAND_SHORT_DOMAIN` and the `NEXT_PUBLIC_{APP,ADMIN,PARTNERS,API}_DOMAIN` overrides; the `app/staging/preview/admin.dub.sh` redirects in `apps/web/next.config.js` derive from `NEXT_PUBLIC_BRAND_DOMAIN` and `NEXT_PUBLIC_SHORT_DOMAIN` (CommonJS cannot import `brand.ts`, so it mirrors the same env vars and defaults; keep them in sync). Defaults equal the old literals, so unset env changes nothing. Intentionally left: the `api.dub.co` rewrite for Dub's own analytics proxy, and `workspace.prisma` plan/quota defaults (changing them needs a migration and a behaviour change; plans are enforced in code via DP-9, which also reverts them). The Group 4 `main.ts` row is now closed.

## Merge tips

Our edits in upstream files are one-line substitutions of a literal with a `brand.ts` constant, so conflicts
resolve by re-applying the substitution.

## Disposition added with the SpaceMarvel rebrand and partner redesign (2026-12-22)

403 more files are now changed on both sides, mostly by the rebrand, the partner screen redesign and the
backlog work. They are listed in `upstream-both-sides.txt`.

**Disposition: ours wins.** Keep our version. Never `git merge upstream/main`. They were recorded as a
group and not reviewed one by one, so when cherry-picking a security or correctness fix from upstream that
touches one of them, merge that change into our version by hand.

## Disposition added with the Dub link removal (2026-12-22)

13 more files are now changed on both sides because Dub links were replaced with this deployment's own
addresses. **Disposition: ours wins** for the links. They are one-line changes, so take upstream's other
changes and re-apply the replacement.

## Disposition added with the portal SpaceMarvel login (2026-12-23)

`apps/web/lib/middleware/partners.ts` now sends the portal's login and register pages to SpaceMarvel SSO.
**Disposition: keep both.** Take upstream's changes and keep that one redirect block and its import.

## Disposition added with referral code sales (2026-12-23)

- `apps/web/lib/tinybird/record-click.ts` skips the bot filter for `trigger: "referral_code"`.
- `apps/web/lib/api/conversions/track-sale.ts` takes an optional `commissionDescription` (the plan bought).
- `apps/web/app/(ee)/partners.dub.co/(dashboard)/programs/[programSlug]/(enrolled)/page-client.tsx` shows the partner's referral code.

**Disposition: keep both.** Take upstream's changes and keep these additions.

## Disposition added with rupee display (2026-12-24)

Rupee sales are shown in rupees. `track-sale.ts` keeps the paid currency on the commission's metadata;
`partner-profile.ts`, `get-earnings-for-partner.ts`, the partner `earnings-table.tsx` and the program
`commissions-table.tsx` show it.
**Disposition: keep both.** Take upstream's changes and keep the `paidIn` lines.

## Disposition added with invitee onboarding fix (2026-12-26)

An invitee with no partner profile looped on session refresh. `use-refresh-session.ts` now refreshes once and
reports `missing`; `auth.tsx` and the program `invite/page.tsx` send that person to onboarding.
**Disposition: keep both.** Take upstream's changes and keep the once-only refresh and onboarding redirects.
