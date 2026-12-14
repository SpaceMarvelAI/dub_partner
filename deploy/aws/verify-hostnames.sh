#!/usr/bin/env bash
# Smoke-test that each hostname reaches its own middleware branch.
#
# apps/web/middleware.ts dispatches on the Host header, in this order:
#   isAppHostname()      -> AppMiddleware        (workspace dashboard)
#   API_HOSTNAMES        -> ApiMiddleware
#   ADMIN_HOSTNAMES      -> AdminMiddleware      (rewrites to /admin.dub.co/*)
#   PARTNERS_HOSTNAMES   -> PartnersMiddleware   (partner portal)
#
# A misconfigured deployment fails silently: every host falls through to
# AppMiddleware and serves the dashboard, with no error anywhere. So the real
# assertion is that the three hosts return DIFFERENT pages for /login. Marker
# matching alone would break on any upstream copy change; divergence will not.
#
# Usage: ./deploy/aws/verify-hostnames.sh
set -uo pipefail

APP_HOST="${APP_HOST:-partners.spacemarvel.com}"
PORTAL_HOST="${PORTAL_HOST:-portal.spacemarvel.com}"
ADMIN_HOST="${ADMIN_HOST:-admin.spacemarvel.com}"

FAILED=0
fail() { echo "    ✗ $1"; FAILED=1; }
pass() { echo "    ✓ $1"; }

fetch() { curl -sS -L -m 20 -o "$2" -w "%{http_code}" "https://$1/login" 2>/dev/null; }
title() { grep -o -i -m1 "<title>[^<]*</title>" "$1" 2>/dev/null | sed 's/<[^>]*>//g' | tr -s ' '; }

echo "==> Health endpoint on each host"
for host in "$APP_HOST" "$PORTAL_HOST" "$ADMIN_HOST"; do
  code=$(curl -sS -m 15 -o /dev/null -w "%{http_code}" "https://$host/api/health" 2>/dev/null)
  if [ "$code" = "200" ]; then pass "$host /api/health -> 200"; else fail "$host /api/health -> ${code:-no response}"; fi
done

echo
echo "==> /login on each host"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
declare -A SIZE TITLE
for pair in "app:$APP_HOST" "portal:$PORTAL_HOST" "admin:$ADMIN_HOST"; do
  name="${pair%%:*}"; host="${pair#*:}"
  code=$(fetch "$host" "$TMP/$name.html")
  size=$(wc -c < "$TMP/$name.html" | tr -d ' ')
  SIZE[$name]=$size
  TITLE[$name]=$(title "$TMP/$name.html")
  echo "    $host -> HTTP $code, ${size} bytes, title: ${TITLE[$name]:-<none>}"
  [ "$code" = "200" ] || fail "$host /login returned $code (expected 200)"
done

echo
echo "==> Hosts must not all serve the same page"
if [ "${SIZE[app]}" = "${SIZE[portal]}" ] && [ "${TITLE[app]}" = "${TITLE[portal]}" ]; then
  fail "portal host serves the same page as the app host — PARTNERS_HOSTNAMES is not matching."
  echo "      Check NEXT_PUBLIC_PARTNERS_DOMAIN was set AT BUILD TIME (it is inlined by Next.js,"
  echo "      so setting it only in the runtime .env has no effect), and that it differs from"
  echo "      NEXT_PUBLIC_APP_DOMAIN — isAppHostname() is tested first and wins."
else
  pass "portal host diverges from the app host"
fi

if [ "${SIZE[app]}" = "${SIZE[admin]}" ] && [ "${TITLE[app]}" = "${TITLE[admin]}" ]; then
  fail "admin host serves the same page as the app host — ADMIN_HOSTNAMES is not matching."
else
  pass "admin host diverges from the app host"
fi

echo
echo "==> Admin access gate"
echo "    AdminMiddleware grants access only to members of NEXT_PUBLIC_ADMIN_WORKSPACE_ID."
echo "    Unset, it falls back to Dub's own workspace id and every user gets a 404."
echo "    Confirm manually: sign in at https://${ADMIN_HOST}/login as a staff user"
echo "    and check you land on the console rather than a 404."

echo
if [ "$FAILED" = "0" ]; then
  echo "✅ Hostname routing looks correct."
else
  echo "✗ Some checks failed (see above)."
  exit 1
fi
