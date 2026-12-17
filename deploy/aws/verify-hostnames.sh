#!/usr/bin/env bash
# Smoke-test that each hostname resolves, is routed by the shared ALB, and hits
# its own middleware branch. Read-only (DNS + HTTPS GETs).
#
# apps/web/middleware.ts dispatches on Host: app -> API -> admin -> partners.
# Branch signals by path:
#   admin host  /login  -> 200 (AdminMiddleware login) or 404 (access gate), NOT 503
#   portal host /login  -> 200 partner-portal login
#   app host    /login  -> 200 dashboard login
# A 5xx anywhere means the ALB rule or target is wrong; 404 from the ALB itself
# (fixed-response) means no host rule matched. All hosts serving the identical
# /login page means every host fell through to AppMiddleware.
#
# Usage: ROOT_DOMAIN=spacemarvel.ai ./deploy/aws/verify-hostnames.sh
set -uo pipefail

ROOT_DOMAIN="${ROOT_DOMAIN:-spacemarvel.ai}"
APP_HOST="${APP_HOST:-partners.${ROOT_DOMAIN}}"
PORTAL_HOST="${PORTAL_HOST:-portal.${ROOT_DOMAIN}}"
ADMIN_HOST="${ADMIN_HOST:-admin.${ROOT_DOMAIN}}"

FAILED=0
fail() { echo "    ✗ $1"; FAILED=1; }
pass() { echo "    ✓ $1"; }
title() { grep -o -i -m1 "<title>[^<]*</title>" "$1" 2>/dev/null | sed 's/<[^>]*>//g' | tr -s ' '; }

TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
declare -A SIZE TITLE CODE
for pair in "app:$APP_HOST" "portal:$PORTAL_HOST" "admin:$ADMIN_HOST"; do
  name="${pair%%:*}"; host="${pair#*:}"
  echo "==> $host ($name)"
  if ! getent hosts "$host" >/dev/null 2>&1 && ! dig +short "$host" 2>/dev/null | grep -q .; then
    fail "$host does not resolve — create the DNS record (see setup-hostnames.sh output)"
    CODE[$name]=000; SIZE[$name]=0; TITLE[$name]=""
    continue
  fi
  pass "resolves"
  h=$(curl -sS -m 15 -o /dev/null -w "%{http_code}" "https://$host/api/health" 2>/dev/null)
  if [[ "$h" =~ ^[0-4][0-9][0-9]$ ]] && [ "$h" != "000" ]; then pass "/api/health -> $h (non-5xx)"; else fail "/api/health -> ${h:-no response}"; fi
  code=$(curl -sS -L -m 20 -o "$TMP/$name.html" -w "%{http_code}" "https://$host/login" 2>/dev/null)
  CODE[$name]=$code
  SIZE[$name]=$(wc -c < "$TMP/$name.html" 2>/dev/null | tr -d ' '); TITLE[$name]=$(title "$TMP/$name.html")
  echo "    /login -> HTTP $code, ${SIZE[$name]} bytes, title: ${TITLE[$name]:-<none>}"
  if [[ "$code" =~ ^5 ]] || [ "$code" = "000" ]; then fail "/login returned ${code} (5xx/no response: ALB rule or target problem)"
  elif [ "$code" = "200" ]; then pass "/login served (middleware branch reached)"
  elif [ "$code" = "404" ]; then
    if [ "$name" = "admin" ]; then pass "admin /login 404: AdminMiddleware gate (set NEXT_PUBLIC_ADMIN_WORKSPACE_ID); routed, not 503"
    else fail "/login 404 — no ALB host rule matched, or wrong middleware branch"; fi
  else pass "/login -> $code (non-5xx)"; fi
done

echo
echo "==> Hosts must not all serve the same page"
if [ "${SIZE[app]}" = "${SIZE[portal]}" ] && [ "${TITLE[app]}" = "${TITLE[portal]}" ] && [ "${CODE[app]}" = "200" ]; then
  fail "portal serves the same page as app — PARTNERS_HOSTNAMES not matching (NEXT_PUBLIC_PARTNERS_DOMAIN is build-time, must differ from NEXT_PUBLIC_APP_DOMAIN)."
else pass "portal diverges from app"; fi
if [ "${SIZE[app]}" = "${SIZE[admin]}" ] && [ "${TITLE[app]}" = "${TITLE[admin]}" ] && [ "${CODE[app]}" = "200" ]; then
  fail "admin serves the same page as app — ADMIN_HOSTNAMES not matching."
else pass "admin diverges from app"; fi

echo
if [ "$FAILED" = "0" ]; then echo "✅ Hostname routing looks correct."; else echo "✗ Some checks failed (see above)."; exit 1; fi
