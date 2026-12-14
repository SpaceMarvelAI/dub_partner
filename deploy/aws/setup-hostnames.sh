#!/usr/bin/env bash
# Provision self-hosted hostnames: ACM certificate, DNS validation, ALB
# listener certificate, and Route 53 alias records.
#
#   partners.spacemarvel.com  workspace dashboard  (the main, public URL)
#   portal.spacemarvel.com    partner portal       (affiliates sign in here)
#   admin.spacemarvel.com     admin console        (staff only)
#
# These MUST be distinct: apps/web/middleware.ts tests isAppHostname() first,
# so a host serving both the app and the partner portal only ever reaches the
# app. Override the set with e.g. SUBDOMAINS="portal" to add one at a time.
#
# Idempotent: re-running reuses an existing certificate for the same domain
# set and upserts (never duplicates) DNS records.
#
# Usage:
#   ./deploy/aws/setup-hostnames.sh            # dry run, prints every change
#   ./deploy/aws/setup-hostnames.sh --apply    # actually makes the changes
#
# Needs: acm:*, route53:*, elasticloadbalancing:Describe*/AddListenerCertificates
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
ROOT_DOMAIN="${ROOT_DOMAIN:-spacemarvel.com}"
read -r -a SUBDOMAINS <<< "${SUBDOMAINS:-partners portal admin}"
# Substring used to find the load balancer when ALB_ARN isn't given.
ALB_NAME_MATCH="${ALB_NAME_MATCH:-affiliate}"

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
run() {
  if $APPLY; then
    "$@"
  else
    echo "    [dry-run] $*"
  fi
}

DOMAINS=()
for sub in "${SUBDOMAINS[@]}"; do DOMAINS+=("${sub}.${ROOT_DOMAIN}"); done
PRIMARY="${DOMAINS[0]}"
SANS=("${DOMAINS[@]:1}")

$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

# ---- 1. certificate ----------------------------------------------------
step "[1/4] ACM certificate for: ${DOMAINS[*]}"
# Match on the full domain set, not just the primary name: an existing cert
# for app.* alone would otherwise be reused and the other three hosts would
# fail TLS.
CERT_ARN=""
while read -r arn; do
  [ -z "$arn" ] && continue
  names=$(aws acm describe-certificate --certificate-arn "$arn" --region "$AWS_REGION" \
    --query "Certificate.[DomainName,SubjectAlternativeNames[]]" --output text | tr '\t' '\n' | sort -u | tr '\n' ' ')
  want=$(printf '%s\n' "${DOMAINS[@]}" | sort -u | tr '\n' ' ')
  if [ "$names" = "$want" ]; then CERT_ARN="$arn"; break; fi
done < <(aws acm list-certificates --region "$AWS_REGION" \
          --includes keyTypes=RSA_1024,RSA_2048,EC_prime256v1,EC_secp384r1 \
          --query "CertificateSummaryList[].CertificateArn" --output text | tr '\t' '\n')

if [ -n "$CERT_ARN" ]; then
  note "reusing $CERT_ARN"
else
  note "requesting a new certificate (DNS validation)"
  # --subject-alternative-names with an empty list is a CLI error, so it is
  # only passed when there is more than one hostname.
  SAN_ARGS=()
  [ ${#SANS[@]} -gt 0 ] && SAN_ARGS=(--subject-alternative-names "${SANS[@]}")
  if $APPLY; then
    CERT_ARN=$(aws acm request-certificate \
      --domain-name "$PRIMARY" \
      "${SAN_ARGS[@]}" \
      --validation-method DNS \
      --region "$AWS_REGION" \
      --query CertificateArn --output text)
    note "created $CERT_ARN"
    # ACM populates the validation records a moment after the request.
    sleep 10
  else
    echo "    [dry-run] aws acm request-certificate --domain-name $PRIMARY ${SAN_ARGS[*]} --validation-method DNS"
    CERT_ARN="arn:aws:acm:${AWS_REGION}:DRYRUN:certificate/dry-run"
  fi
fi

# ---- 2. hosted zone ----------------------------------------------------
step "[2/4] Route 53 hosted zone for ${ROOT_DOMAIN}"
ZONE_ID=$(aws route53 list-hosted-zones-by-name --dns-name "${ROOT_DOMAIN}." \
  --query "HostedZones[?Name=='${ROOT_DOMAIN}.'].Id | [0]" --output text 2>/dev/null || echo "None")
ZONE_ID="${ZONE_ID##*/}"
HAS_ZONE=true
if [ -z "$ZONE_ID" ] || [ "$ZONE_ID" = "None" ]; then
  HAS_ZONE=false
  note "no hosted zone found — DNS records will be PRINTED for you to add at your registrar"
else
  note "zone $ZONE_ID"
fi

# ---- 3. DNS validation records ----------------------------------------
step "[3/4] Certificate validation records"
if $APPLY; then
  VALIDATION=$(aws acm describe-certificate --certificate-arn "$CERT_ARN" --region "$AWS_REGION" \
    --query "Certificate.DomainValidationOptions[].ResourceRecord.[Name,Value]" --output text)
  if [ -z "$VALIDATION" ]; then
    echo "    ✗ ACM has not published validation records yet. Re-run in a minute."
    exit 1
  fi
  while read -r name value; do
    [ -z "$name" ] && continue
    if $HAS_ZONE; then
      note "UPSERT CNAME $name"
      aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" \
        --change-batch "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$name\",\"Type\":\"CNAME\",\"TTL\":300,\"ResourceRecords\":[{\"Value\":\"$value\"}]}}]}" >/dev/null
    else
      echo "    ADD AT REGISTRAR:  CNAME  $name  ->  $value"
    fi
  done <<< "$VALIDATION"

  if $HAS_ZONE; then
    note "waiting for ACM to validate (up to ~10 min)"
    aws acm wait certificate-validated --certificate-arn "$CERT_ARN" --region "$AWS_REGION"
    note "✓ issued"
  else
    echo "    Add the records above, wait for issuance, then re-run with --apply."
    exit 0
  fi
else
  echo "    [dry-run] would read ACM validation records and upsert them into Route 53"
fi

# ---- 4. ALB: attach cert + alias records -------------------------------
step "[4/4] Load balancer"
ALB_ARN="${ALB_ARN:-$(aws elbv2 describe-load-balancers --region "$AWS_REGION" \
  --query "LoadBalancers[?contains(LoadBalancerName, \`${ALB_NAME_MATCH}\`)].LoadBalancerArn | [0]" \
  --output text 2>/dev/null || echo None)}"
if [ -z "$ALB_ARN" ] || [ "$ALB_ARN" = "None" ]; then
  echo "    ✗ No load balancer matching '${ALB_NAME_MATCH}'. Set ALB_ARN=... and re-run."
  exit 1
fi
read -r ALB_DNS ALB_ZONE < <(aws elbv2 describe-load-balancers --load-balancer-arns "$ALB_ARN" \
  --region "$AWS_REGION" --query "LoadBalancers[0].[DNSName,CanonicalHostedZoneId]" --output text)
note "alb $ALB_DNS"

LISTENER_ARN=$(aws elbv2 describe-listeners --load-balancer-arn "$ALB_ARN" --region "$AWS_REGION" \
  --query "Listeners[?Port==\`443\`].ListenerArn | [0]" --output text)
if [ -z "$LISTENER_ARN" ] || [ "$LISTENER_ARN" = "None" ]; then
  echo "    ✗ No HTTPS:443 listener on this load balancer. Create one first."
  exit 1
fi

# Added as an SNI certificate, not --certificates on the listener, so the
# existing default certificate keeps serving whatever is already live.
note "attaching certificate to listener"
run aws elbv2 add-listener-certificates --listener-arn "$LISTENER_ARN" \
  --certificates "CertificateArn=$CERT_ARN" --region "$AWS_REGION"

# All four hosts hit the same target group; apps/web/middleware.ts does the
# routing by Host header, so no per-host listener rules are needed.
for domain in "${DOMAINS[@]}"; do
  note "A-alias $domain -> $ALB_DNS"
  if $HAS_ZONE; then
    run aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" \
      --change-batch "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$domain\",\"Type\":\"A\",\"AliasTarget\":{\"HostedZoneId\":\"$ALB_ZONE\",\"DNSName\":\"$ALB_DNS\",\"EvaluateTargetHealth\":false}}}]}"
  else
    echo "    ADD AT REGISTRAR:  CNAME  $domain  ->  $ALB_DNS"
  fi
done

echo
if $APPLY; then
  echo "✅ Done. Verify with ./deploy/aws/verify-hostnames.sh"
else
  echo "Dry run complete. Re-run with --apply to make these changes."
fi
