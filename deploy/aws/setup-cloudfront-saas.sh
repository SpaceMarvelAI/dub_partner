#!/usr/bin/env bash
# CloudFront SaaS Manager for customer custom domains (ADR 0001, DP-3.3..3.6).
#
# Creates (or finds, by name/comment) in the CloudFront control plane:
#   1. a connection group     -> gives the routing endpoint customers CNAME to
#   2. a multi-tenant distribution (the tenant parent): origin = the existing ALB
#      over HTTPS, CachingDisabled, AllViewer origin request policy (all
#      headers/query strings/cookies forwarded), optional WAF
# Then prints the env the app needs. One distribution TENANT per customer domain
# is created by the app / migrate-domains-to-cloudfront.ts, not here.
#
# UNVERIFIED CLI SURFACE: SaaS Manager is new. The subcommands used below
# (create-connection-group, list-connection-groups, create-distribution with
# ConnectionMode=tenant-only, list-distributions) match the CloudFront API as
# of writing, but the exact multi-tenant DistributionConfig fields (TenantConfig,
# ConnectionGroupId placement) are NOT confirmed. Check
#   aws cloudfront create-distribution help
# on your CLI version (needs a recent v2). If the dry run's JSON is rejected,
# create the distribution once in the console (CloudFront > Distributions >
# Create > Multi-tenant), then re-run with DISTRIBUTION_ID=<id>.
#
# Usage:
#   ORIGIN_DOMAIN=my-alb-123.ap-south-1.elb.amazonaws.com ./deploy/aws/setup-cloudfront-saas.sh
#   ... --apply
#   ./deploy/aws/setup-cloudfront-saas.sh --print-iam   # IAM policy for the app role
#
# CloudFront is global; its API lives in us-east-1. Dry run by default.
set -euo pipefail

AWS_REGION="${AWS_REGION:-us-east-1}"   # CloudFront control plane + tenant certs
NAME_PREFIX="${NAME_PREFIX:-dub-custom-domains}"
CONNECTION_GROUP_NAME="${CONNECTION_GROUP_NAME:-${NAME_PREFIX}-cg}"
DISTRIBUTION_COMMENT="${DISTRIBUTION_COMMENT:-${NAME_PREFIX}-tenant-parent}"
ORIGIN_DOMAIN="${ORIGIN_DOMAIN:-}"      # existing ALB DNS name
DISTRIBUTION_ID="${DISTRIBUTION_ID:-}"  # set to skip creation
WAF_WEB_ACL_ARN="${WAF_WEB_ACL_ARN:-}"  # optional placeholder; WAF v2 CLOUDFRONT scope
# AWS managed policy IDs (stable, global).
CACHING_DISABLED_POLICY_ID="4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
ALL_VIEWER_ORP_ID="216adef6-5c7f-47e4-b989-5492eafa07d3"
export AWS_PAGER=""

if [ "${1:-}" = "--print-iam" ]; then
  cat <<'JSON'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "TenantLifecycle",
      "Effect": "Allow",
      "Action": [
        "cloudfront:CreateDistributionTenant",
        "cloudfront:GetDistributionTenant",
        "cloudfront:UpdateDistributionTenant",
        "cloudfront:DeleteDistributionTenant",
        "cloudfront:ListDistributionTenants",
        "cloudfront:ListDistributionTenantsByCustomization",
        "cloudfront:VerifyDnsConfiguration",
        "cloudfront:GetManagedCertificateDetails",
        "cloudfront:AssociateDistributionTenantWebACL",
        "cloudfront:GetConnectionGroup",
        "cloudfront:ListConnectionGroups",
        "cloudfront:GetDistribution"
      ],
      "Resource": "*"
    },
    {
      "Sid": "CertRead",
      "Effect": "Allow",
      "Action": ["acm:DescribeCertificate", "acm:ListCertificates"],
      "Resource": "*"
    }
  ]
}
JSON
  echo "# Action names are best-effort; confirm against the IAM service reference for CloudFront." >&2
  exit 0
fi

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true
step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
fail() { echo "    ✗ $1" >&2; exit 1; }
run() { if $APPLY; then "$@"; else echo "    [dry-run] $*"; fi; }
cf() { aws cloudfront "$@" --region "$AWS_REGION"; }
$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }
[ -n "$ORIGIN_DOMAIN" ] || [ -n "$DISTRIBUTION_ID" ] || fail "Set ORIGIN_DOMAIN (the ALB DNS name)."

step "[1/3] Connection group ${CONNECTION_GROUP_NAME}"
CG_ID=$(cf list-connection-groups \
  --query "ConnectionGroups[?Name=='${CONNECTION_GROUP_NAME}'].Id | [0]" --output text 2>/dev/null || echo None)
if [ -n "$CG_ID" ] && [ "$CG_ID" != "None" ]; then
  note "exists: $CG_ID"
else
  run aws cloudfront create-connection-group --name "$CONNECTION_GROUP_NAME" --enabled --region "$AWS_REGION"
  CG_ID=$($APPLY && cf list-connection-groups \
    --query "ConnectionGroups[?Name=='${CONNECTION_GROUP_NAME}'].Id | [0]" --output text || echo "<connection-group-id>")
fi
ROUTING_ENDPOINT=$($APPLY && cf get-connection-group --identifier "$CG_ID" \
  --query "ConnectionGroup.RoutingEndpoint" --output text || echo "<id>.cloudfront.net")

step "[2/3] Multi-tenant distribution (origin ${ORIGIN_DOMAIN:-n/a})"
if [ -z "$DISTRIBUTION_ID" ]; then
  DISTRIBUTION_ID=$(cf list-distributions \
    --query "DistributionList.Items[?Comment=='${DISTRIBUTION_COMMENT}'].Id | [0]" --output text 2>/dev/null || echo None)
fi
if [ -n "$DISTRIBUTION_ID" ] && [ "$DISTRIBUTION_ID" != "None" ]; then
  note "exists: $DISTRIBUTION_ID"
else
  CFG=$(mktemp)
  cat > "$CFG" <<JSON
{
  "CallerReference": "${DISTRIBUTION_COMMENT}",
  "Comment": "${DISTRIBUTION_COMMENT}",
  "Enabled": true,
  "ConnectionMode": "tenant-only",
  "Origins": { "Quantity": 1, "Items": [ {
    "Id": "alb", "DomainName": "${ORIGIN_DOMAIN}",
    "CustomOriginConfig": { "HTTPPort": 80, "HTTPSPort": 443,
      "OriginProtocolPolicy": "https-only",
      "OriginSslProtocols": { "Quantity": 1, "Items": ["TLSv1.2"] } } } ] },
  "DefaultCacheBehavior": {
    "TargetOriginId": "alb",
    "ViewerProtocolPolicy": "redirect-to-https",
    "CachePolicyId": "${CACHING_DISABLED_POLICY_ID}",
    "OriginRequestPolicyId": "${ALL_VIEWER_ORP_ID}",
    "AllowedMethods": { "Quantity": 7,
      "Items": ["GET","HEAD","OPTIONS","PUT","POST","PATCH","DELETE"],
      "CachedMethods": { "Quantity": 2, "Items": ["GET","HEAD"] } } }${WAF_WEB_ACL_ARN:+,
  "WebACLId": "${WAF_WEB_ACL_ARN}"}
}
JSON
  note "config: $CFG (multi-tenant fields unverified, see header)"
  run aws cloudfront create-distribution --distribution-config "file://$CFG" --region "$AWS_REGION"
  DISTRIBUTION_ID=$($APPLY && cf list-distributions \
    --query "DistributionList.Items[?Comment=='${DISTRIBUTION_COMMENT}'].Id | [0]" --output text || echo "<distribution-id>")
fi
note "Origin must accept the customer Host header (ALB/app already routes by Host)."
note "Open the ALB SG to CloudFront (managed prefix list com.amazonaws.global.cloudfront.origin-facing)."

step "[3/3] App environment"
cat <<ENV
    CUSTOM_DOMAIN_PROVIDER=cloudfront        # flip last, after migration
    CLOUDFRONT_MULTI_TENANT_DISTRIBUTION_ID=${DISTRIBUTION_ID}
    CLOUDFRONT_CONNECTION_GROUP_ID=${CG_ID}
    CLOUDFRONT_ROUTING_ENDPOINT=${ROUTING_ENDPOINT}
    NEXT_PUBLIC_CUSTOM_DOMAIN_CNAME_TARGET=${ROUTING_ENDPOINT}   # build arg
ENV
note "Customers CNAME to the routing endpoint. Attach the IAM policy from --print-iam to the app role."
