#!/usr/bin/env bash
# Route partners./portal./admin.$ROOT_DOMAIN to the Dub target group on the
# SHARED ALB. Purely ADDITIVE: it only creates host-header forward rules and
# never modifies or deletes existing rules, target groups or certificates.
#
# Hosts must be distinct (apps/web/middleware.ts dispatches on Host and tests
# isAppHostname() first). All three forward to the same target group.
#
# Does:
#   1. verifies an ACM cert covering the hosts exists (read-only, no request)
#   2. adds a host-header rule per host on the listener, unless one already
#      exists for that host; priority = next free one starting at 40
#   3. PRINTS the DNS records needed (CNAME to the ALB DNS name). It never
#      creates DNS; the zone may live elsewhere.
#
# Usage:
#   ./deploy/aws/setup-hostnames.sh            # dry run (default)
#   ./deploy/aws/setup-hostnames.sh --apply    # create the listener rules
#
# Env: ROOT_DOMAIN (spacemarvel.ai) ALB_NAME (finxi-api-alb)
#      TARGET_GROUP_NAME (affiliate-app-tg) LISTENER_PORT (443)
#      SUBDOMAINS ("partners portal admin") START_PRIORITY (40) AWS_REGION
# Needs (read): elasticloadbalancing:Describe*, acm:List/DescribeCertificate
# Needs (apply): elasticloadbalancing:CreateRule
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
ROOT_DOMAIN="${ROOT_DOMAIN:-spacemarvel.ai}"
ALB_NAME="${ALB_NAME:-finxi-api-alb}"
TARGET_GROUP_NAME="${TARGET_GROUP_NAME:-affiliate-app-tg}"
LISTENER_PORT="${LISTENER_PORT:-443}"
START_PRIORITY="${START_PRIORITY:-40}"
read -r -a SUBDOMAINS <<< "${SUBDOMAINS:-partners portal admin}"

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
die() { echo "    ✗ $1"; exit 1; }

$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

DOMAINS=()
for sub in "${SUBDOMAINS[@]}"; do DOMAINS+=("${sub}.${ROOT_DOMAIN}"); done

# ---- 1. load balancer, listener, target group --------------------------
step "[1/4] Shared ALB ${ALB_NAME}, listener :${LISTENER_PORT}, target group ${TARGET_GROUP_NAME}"
read -r ALB_ARN ALB_DNS < <(aws elbv2 describe-load-balancers --names "$ALB_NAME" --region "$AWS_REGION" \
  --query "LoadBalancers[0].[LoadBalancerArn,DNSName]" --output text 2>/dev/null) \
  || die "Load balancer '${ALB_NAME}' not found in ${AWS_REGION}. Set ALB_NAME=..."
LISTENER_ARN=$(aws elbv2 describe-listeners --load-balancer-arn "$ALB_ARN" --region "$AWS_REGION" \
  --query "Listeners[?Port==\`${LISTENER_PORT}\`].ListenerArn | [0]" --output text)
[ -n "$LISTENER_ARN" ] && [ "$LISTENER_ARN" != "None" ] || die "No listener on port ${LISTENER_PORT} for ${ALB_NAME}."
TG_ARN=$(aws elbv2 describe-target-groups --names "$TARGET_GROUP_NAME" --region "$AWS_REGION" \
  --query "TargetGroups[0].TargetGroupArn" --output text 2>/dev/null) \
  || die "Target group '${TARGET_GROUP_NAME}' not found. Set TARGET_GROUP_NAME=..."
note "alb      $ALB_DNS"
note "listener $LISTENER_ARN"
note "tg       $TARGET_GROUP_NAME"

# ---- 2. certificate coverage (read-only) -------------------------------
step "[2/4] ACM certificate coverage (read-only)"
# A name is covered by an exact SAN or a one-label wildcard (*.root).
mapfile -t CERT_ARNS < <(aws acm list-certificates --region "$AWS_REGION" \
  --certificate-statuses ISSUED --query "CertificateSummaryList[].CertificateArn" --output text | tr '\t' '\n')
COVERED=" "
for arn in "${CERT_ARNS[@]}"; do
  [ -z "$arn" ] && continue
  for n in $(aws acm describe-certificate --certificate-arn "$arn" --region "$AWS_REGION" \
      --query "Certificate.SubjectAlternativeNames[]" --output text); do
    for d in "${DOMAINS[@]}"; do
      if [ "$n" = "$d" ] || [ "$n" = "*.${d#*.}" ]; then COVERED+="$d "; fi
    done
  done
done
for d in "${DOMAINS[@]}"; do
  if [[ "$COVERED" == *" $d "* ]]; then note "✓ $d covered by an issued ACM cert"
  else note "⚠ $d NOT covered by any issued ACM cert in ${AWS_REGION} (request one; this script will not)"; fi
done
note "Cert must also be on the listener (SNI) or be its default; check:"
note "  aws elbv2 describe-listener-certificates --listener-arn <listener> --region ${AWS_REGION}"

# ---- 3. host-header rules ---------------------------------------------
step "[3/4] Host-header forward rules (additive only)"
RULES=$(aws elbv2 describe-rules --listener-arn "$LISTENER_ARN" --region "$AWS_REGION" --output json)
USED=" $(echo "$RULES" | python3 -c 'import sys,json;print(" ".join(r["Priority"] for r in json.load(sys.stdin)["Rules"]))') "
has_host_rule() {
  echo "$RULES" | python3 -c '
import sys,json
h=sys.argv[1]
for r in json.load(sys.stdin)["Rules"]:
    for c in r.get("Conditions",[]):
        vals=(c.get("HostHeaderConfig") or {}).get("Values") or c.get("Values") or []
        if c.get("Field")=="host-header" and h in vals: sys.exit(0)
sys.exit(1)' "$1"
}
PRIO=$((START_PRIORITY - 1))
for d in "${DOMAINS[@]}"; do
  if has_host_rule "$d"; then note "skip $d: host-header rule already exists"; continue; fi
  PRIO=$((PRIO + 1))
  while [[ "$USED" == *" $PRIO "* ]]; do PRIO=$((PRIO + 1)); done
  USED+="$PRIO "
  note "rule priority $PRIO: Host=$d -> $TARGET_GROUP_NAME"
  cmd=(aws elbv2 create-rule --listener-arn "$LISTENER_ARN" --priority "$PRIO"
    --conditions "Field=host-header,HostHeaderConfig={Values=[$d]}"
    --actions "Type=forward,TargetGroupArn=$TG_ARN" --region "$AWS_REGION")
  if $APPLY; then "${cmd[@]}" >/dev/null; else echo "    [dry-run] ${cmd[*]}"; fi
done

# ---- 4. DNS (printed, never created) -----------------------------------
step "[4/4] DNS records needed (create in Route 53 / your DNS provider)"
for d in "${DOMAINS[@]}"; do
  echo "    CNAME  $d  ->  $ALB_DNS     (or Route 53 alias A/AAAA to the ALB)"
done
note "Note: a CNAME is not allowed at the zone apex; these are subdomains so it is fine."

echo
if $APPLY; then echo "✅ Done. Verify with ./deploy/aws/verify-hostnames.sh"
else echo "Dry run complete. Re-run with --apply to create the listener rules."; fi
