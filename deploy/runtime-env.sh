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
# Unset var  -> the SpaceMarvel default below (partners/portal/admin.spacemarvel.com).
# Empty var  -> dub's own fallback (what an empty value gave when it was baked in at build
#               time: e.g. API -> http://api.localhost:8888). Never an empty string: the build
#               folds `VALUE || fallback` into the placeholder, so an empty swap would drop the
#               fallback and break code such as `new URL(path, API_DOMAIN)`.
set -eu

NEXT_DIR=/app/apps/web/.next
SED_ARGS=""

# queue the swap of one placeholder: the full origin first, then the bare hostname
# (in case the build already stripped the scheme). Dots in the placeholder are escaped;
# &, | and \ in the value are escaped for sed.
swap() {
  name=$1
  value=$2
  [ -n "$value" ] || value=$4
  pattern=$(printf '%s' "$3" | sed 's/[.]/\\./g')
  esc_value=$(printf '%s' "$value" | sed 's/[&|\\]/\\&/g')
  esc_host=$(printf '%s' "$value" | sed -E 's#^https?://##; s#/+$##' | sed 's/[&|\\]/\\&/g')
  SED_ARGS="$SED_ARGS -e s|https://${pattern}|${esc_value}|g -e s|${pattern}|${esc_host}|g"
  export "$name=$value"
  echo "runtime-env: $name=${value:-<empty>}"
}

#    env var                     unset -> default                           placeholder host                     empty -> dub fallback
swap NEXT_PUBLIC_APP_DOMAIN      "${NEXT_PUBLIC_APP_DOMAIN-https://partners.spacemarvel.com}" sm-app-domain.runtime.invalid      http://localhost:8888
swap NEXT_PUBLIC_PARTNERS_DOMAIN "${NEXT_PUBLIC_PARTNERS_DOMAIN-https://portal.spacemarvel.com}" sm-partners-domain.runtime.invalid http://partners.localhost:8888
swap NEXT_PUBLIC_ADMIN_DOMAIN    "${NEXT_PUBLIC_ADMIN_DOMAIN-https://admin.spacemarvel.com}"  sm-admin-domain.runtime.invalid    http://admin.localhost:8888
swap NEXT_PUBLIC_API_DOMAIN      "${NEXT_PUBLIC_API_DOMAIN-}"                                sm-api-domain.runtime.invalid      http://api.localhost:8888

# one search over the build output (the build cache is skipped: it is not served),
# then one sed per matching file (~50 files)
grep -rlE 'sm-(app|partners|admin|api)-domain\.runtime\.invalid' --exclude-dir=cache "$NEXT_DIR" 2>/dev/null |
  while IFS= read -r f; do
    # shellcheck disable=SC2086 # SED_ARGS is a list of -e expressions without spaces
    sed -i $SED_ARGS "$f"
  done
echo "runtime-env: domains set"

exec "$@"
