#!/usr/bin/env bash
# DP-16.4 — report how far this fork has drifted from dubinc/dub.
#
# Prints a Markdown report on stdout. Exits non-zero ONLY when a file that was
# not previously conflict-prone has become conflict-prone, i.e. when something
# new appears in both our diff and upstream's. Raw drift counts always grow and
# are not, by themselves, a reason to fail anything.
#
# Usage:
#   scripts/upstream-drift.sh                 # report on the current branch
#   BASELINE=docs/upstream-both-sides.txt scripts/upstream-drift.sh
#
# This script only ever FETCHES from upstream. It never merges and never
# pushes. See docs/upstream.md for why `git merge upstream/main` must not be
# run on this repository.
set -euo pipefail

UPSTREAM_URL="${UPSTREAM_URL:-https://github.com/dubinc/dub.git}"
BASELINE="${BASELINE:-docs/upstream-both-sides.txt}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if ! git remote get-url upstream >/dev/null 2>&1; then
  git remote add upstream "$UPSTREAM_URL"
  # Same guard deploy/… relies on: make a push physically impossible rather
  # than relying on nobody typing it.
  git remote set-url --push upstream DISABLED_PUSH_TO_UPSTREAM
fi

git fetch --quiet upstream --no-tags main

MERGE_BASE="$(git merge-base HEAD upstream/main)"
read -r AHEAD BEHIND <<<"$(git rev-list --left-right --count HEAD...upstream/main)"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
git diff --name-only "${MERGE_BASE}..HEAD"          | sort > "$TMP/ours"
git diff --name-only "${MERGE_BASE}..upstream/main" | sort > "$TMP/theirs"
comm -12 "$TMP/ours" "$TMP/theirs" > "$TMP/both"

OURS_N=$(wc -l < "$TMP/ours"); THEIRS_N=$(wc -l < "$TMP/theirs"); BOTH_N=$(wc -l < "$TMP/both")

echo "## Upstream drift against dubinc/dub"
echo
echo "| | |"
echo "| --- | --- |"
echo "| Fork point | \`$(git rev-parse --short "$MERGE_BASE")\` — $(git log -1 --format=%cs "$MERGE_BASE") |"
echo "| Commits ours / theirs since | **${AHEAD}** / **${BEHIND}** |"
echo "| Files changed ours / theirs | ${OURS_N} / ${THEIRS_N} |"
echo "| **Changed on both sides** | **${BOTH_N}** |"
echo

STATUS=0
if [ -f "$BASELINE" ]; then
  sort "$BASELINE" | grep -v '^[[:space:]]*$' > "$TMP/baseline"
  comm -23 "$TMP/both" "$TMP/baseline" > "$TMP/new"
  comm -13 "$TMP/both" "$TMP/baseline" > "$TMP/gone"
  NEW_N=$(wc -l < "$TMP/new"); GONE_N=$(wc -l < "$TMP/gone")

  if [ "$NEW_N" -gt 0 ]; then
    STATUS=1
    echo "### :warning: ${NEW_N} newly conflict-prone file(s)"
    echo
    echo "These are changed on both sides but are not in \`${BASELINE}\`."
    echo "Give each one a disposition in \`docs/upstream.md\`, then add it to the baseline."
    echo
    sed 's/^/- `/; s/$/`/' "$TMP/new"
    echo
  else
    echo "### :white_check_mark: No newly conflict-prone files"
    echo
    echo "Every both-sides file is already dispositioned in \`${BASELINE}\`."
    echo
  fi

  if [ "$GONE_N" -gt 0 ]; then
    echo "<details><summary>${GONE_N} baseline file(s) no longer conflicting</summary>"
    echo
    sed 's/^/- `/; s/$/`/' "$TMP/gone"
    echo
    echo "</details>"
    echo
  fi
else
  echo "_No baseline at \`${BASELINE}\`; reporting counts only._"
  echo
fi

exit "$STATUS"
