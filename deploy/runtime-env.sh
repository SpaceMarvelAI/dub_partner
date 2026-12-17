#!/bin/sh
# Container entrypoint: puts this environment's domains into the built app at start-up,
# so one image runs on dev, staging and prod and only the task settings change.
#
# Next.js inlines NEXT_PUBLIC_* values into the bundle at build time. The Dockerfile
# builds with placeholder origins (https://sm-<name>.runtime.invalid, valid URLs so the
# build can parse them); this script swaps each one for the matching env var, first the
# full origin, then the bare hostname (in case the build already stripped the scheme),
# then starts the given command.
#
# Unset var  -> the old built-in default below (same result as before this script).
# Empty var  -> empty (e.g. NEXT_PUBLIC_API_DOMAIN=, the API answers on the app host).
set -eu

NEXT_DIR=/app/apps/web/.next

# replace every $1 with $2 in the build output
replace() {
  escaped=$(printf '%s' "$2" | sed 's/[&|\\]/\\&/g')
  pattern=$(printf '%s' "$1" | sed 's/[.]/\\./g')
  grep -rlF "$1" "$NEXT_DIR" 2>/dev/null | while IFS= read -r f; do
    sed -i "s|${pattern}|${escaped}|g" "$f"
  done
}

swap() {
  name=$1
  value=$2
  host=$3
  replace "https://$host" "$value"
  replace "$host" "$(printf '%s' "$value" | sed -E 's#^https?://##; s#/+$##')"
  export "$name=$value"
  echo "runtime-env: $name=${value:-<empty>}"
}

swap NEXT_PUBLIC_APP_DOMAIN "${NEXT_PUBLIC_APP_DOMAIN-https://partners.spacemarvel.com}" sm-app-domain.runtime.invalid
swap NEXT_PUBLIC_PARTNERS_DOMAIN "${NEXT_PUBLIC_PARTNERS_DOMAIN-https://portal.spacemarvel.com}" sm-partners-domain.runtime.invalid
swap NEXT_PUBLIC_ADMIN_DOMAIN "${NEXT_PUBLIC_ADMIN_DOMAIN-https://admin.spacemarvel.com}" sm-admin-domain.runtime.invalid
swap NEXT_PUBLIC_API_DOMAIN "${NEXT_PUBLIC_API_DOMAIN-}" sm-api-domain.runtime.invalid

exec "$@"
