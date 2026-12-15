# Upstream: dubinc/dub

This fork tracks [dubinc/dub](https://github.com/dubinc/dub). This file records the
fork point and how to measure drift. (DP-16.1)

The merge cadence, owners and the handling of each conflict-prone file are DP-16.3
and are not settled here.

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

| | |
| --- | --- |
| Commit | `228c5f2d0d9fe58f614a1e28a91bf972b13ab539` |
| Date | 2026-09-14 |
| Author | Steven Tey |
| Subject | improve partner link dropdown |
| Upstream branch | `main` |

This is the merge base of our work and `upstream/main`, not a commit we chose: it is
what `git merge-base HEAD upstream/main` returns. It is recorded here so that drift can
still be measured if the branch is ever rebased or the history is rewritten, which would
move the computed merge base.

## Drift at the time of recording

Measured 2026-12-15, with `HEAD` at `feat/productionization-p0`:

| | Count |
| --- | --- |
| Our commits since the fork point | 34 |
| Upstream commits since the fork point | 1,653 |
| Files we changed | 66 |
| Files upstream changed | 2,888 |
| **Files both sides changed** | **26** |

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
