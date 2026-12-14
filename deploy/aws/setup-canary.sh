#!/usr/bin/env bash
# Synthetic canary for the redirect path (DP-11).
#
# Resolves a REAL short link end to end, once a minute, from outside AWS's
# view of our own stack: DNS -> ALB -> EC2 -> middleware -> ps-http-sim -> RDS.
# It asserts the thing no infrastructure metric can assert — that the link
# returns a 3xx to the RIGHT destination. A link that 200s with an error page,
# or 302s to the wrong URL, is invisible to every alarm in setup-monitoring.sh.
#
# ---------------------------------------------------------------------------
# WHY A SCHEDULED LAMBDA AND NOT CLOUDWATCH SYNTHETICS
# ---------------------------------------------------------------------------
# CloudWatch Synthetics bills $0.0012 per canary run. At one run a minute:
#   43,200 runs/month x $0.0012                        = $51.84
#   + S3 artifact storage, its CloudWatch Logs, and the
#     several custom metrics each canary publishes     ~ $3
#   ------------------------------------------------------------- ~ $55/month
#
# This Lambda, same schedule:
#   Lambda requests   43,200 x $0.20/1M                = $0.009
#   Lambda compute    128 MB x ~0.4s x 43,200          = $0.036
#   EventBridge       scheduled rules on the default bus are free
#   PutMetricData     43,200 calls x $0.01/1,000       = $0.432
#   Custom metrics    2 metrics x $0.30                = $0.600
#   CloudWatch Logs   ~4 MB/month ingest               ~ $0.00 (free tier)
#   ------------------------------------------------------------- ~ $1.08/month
#
# (us-east-1 list prices; ap-south-1 differs by a few percent and the ~50x
# ratio is unaffected.)
#
# What that 50x buys with Synthetics is a headless Chrome: full page load,
# screenshots, HAR files, visual regression. A short-link redirect is a single
# HTTP request whose entire assertion is "status is 3xx and Location contains
# X" — there is no page to render and no screenshot worth storing. Paying $54
# a month for a browser we would not use is not defensible on a deployment
# whose whole compute footprint is one EC2 instance.
#
# Revisit this if the check ever needs to assert on rendered content (the
# password-protected link page, link cloaking, or the OG proxy page) — then
# Synthetics earns its price and this script should be replaced, not extended.
# ---------------------------------------------------------------------------
#
# Idempotent: re-running updates the function code and config in place and
# upserts the rule, targets and alarms.
#
# Usage:
#   CANARY_URL=https://your.short.domain/canary \
#   CANARY_EXPECT_LOCATION=https://example.com/canary-target \
#     ./deploy/aws/setup-canary.sh            # dry run
#   ... ./deploy/aws/setup-canary.sh --apply  # for real
#
# Needs: iam:CreateRole/AttachRolePolicy/PutRolePolicy/PassRole, lambda:*,
#        events:PutRule/PutTargets, cloudwatch:PutMetricAlarm, sns:ListTopics
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
FUNCTION_NAME="${FUNCTION_NAME:-affiliate-redirect-canary}"
ROLE_NAME="${ROLE_NAME:-affiliate-redirect-canary-role}"
RULE_NAME="${RULE_NAME:-affiliate-redirect-canary-schedule}"
METRIC_NAMESPACE="${METRIC_NAMESPACE:-Affiliate/Canary}"
ALARM_PREFIX="${ALARM_PREFIX:-affiliate}"
# Must match setup-monitoring.sh — the canary pages through the same topic so
# there is one place to confirm a subscription and one place to silence.
SNS_TOPIC_NAME="${SNS_TOPIC_NAME:-affiliate-pager}"

# The short link to resolve. This MUST be a link created specifically for the
# canary, in a workspace nobody will tidy up, with a destination you control.
# Do not point it at a customer's link: the canary deletes nobody's data but it
# does make the link's existence load-bearing, and a customer archiving their
# own link would page you at 3am.
CANARY_URL="${CANARY_URL:-}"
# Substring the Location header must contain. Checking the full URL is too
# brittle (Dub appends query params for click tracking); checking only "is it
# a 3xx" is too weak (a redirect to the wrong place still 3xxs). A substring of
# the destination origin+path is the useful middle.
CANARY_EXPECT_LOCATION="${CANARY_EXPECT_LOCATION:-}"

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

$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

# ---- 0. inputs ---------------------------------------------------------
step "[0/5] Checking inputs"
if [ -z "$CANARY_URL" ]; then
  echo "    ✗ CANARY_URL is not set — there is nothing to resolve."
  echo
  echo "      Create a dedicated short link first (dashboard or API), pointing"
  echo "      at a stable URL you control, then:"
  echo "        CANARY_URL=https://your.short.domain/canary \\"
  echo "        CANARY_EXPECT_LOCATION=https://example.com/canary-target \\"
  echo "          $0 --apply"
  exit 1
fi
if [ -z "$CANARY_EXPECT_LOCATION" ]; then
  note "⚠ CANARY_EXPECT_LOCATION is unset — the canary will only assert that the"
  note "  response is a 3xx, not that it points anywhere sensible. Set it."
fi
note "url      ${CANARY_URL}"
note "expect   ${CANARY_EXPECT_LOCATION:-<any 3xx>}"

ACCOUNT_ID="${ACCOUNT_ID:-$(aws sts get-caller-identity --query Account --output text 2>/dev/null || echo "")}"
if [ -z "$ACCOUNT_ID" ]; then
  echo "    ✗ Could not read the AWS account id. Are credentials configured?"
  echo "      Try: aws sts get-caller-identity --region ${AWS_REGION}"
  exit 1
fi
note "account  ${ACCOUNT_ID}"

# ---- 1. execution role -------------------------------------------------
step "[1/5] IAM execution role"
ROLE_ARN=$(aws iam get-role --role-name "$ROLE_NAME" --query "Role.Arn" --output text 2>/dev/null || echo "")
if [ -n "$ROLE_ARN" ]; then
  note "reusing ${ROLE_ARN}"
else
  note "creating ${ROLE_NAME}"
  run aws iam create-role --role-name "$ROLE_NAME" \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
  ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${ROLE_NAME}"
  # IAM is eventually consistent: Lambda will reject a role it cannot see yet.
  $APPLY && sleep 10
fi
# Both idempotent — re-attaching the same policy is a no-op.
run aws iam attach-role-policy --role-name "$ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole
# Scoped to this namespace: the canary should never be able to overwrite
# another metric, and PutMetricData has no resource-level permissions, so the
# namespace condition key is the only control available.
run aws iam put-role-policy --role-name "$ROLE_NAME" --policy-name canary-put-metrics \
  --policy-document "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Effect\":\"Allow\",\"Action\":\"cloudwatch:PutMetricData\",\"Resource\":\"*\",\"Condition\":{\"StringEquals\":{\"cloudwatch:namespace\":\"${METRIC_NAMESPACE}\"}}}]}"

# ---- 2. package the function ------------------------------------------
step "[2/5] Packaging the canary"
BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT
cat > "${BUILD_DIR}/canary.py" <<'PYEOF'
"""Resolve one real short link and publish the result to CloudWatch.

Stdlib only (http.client, not urllib) so there is nothing to bundle, and so
redirects are never followed: urllib's opener chases 3xx by default, which
would turn "the redirect works" into "the destination site is up" and page us
for somebody else's outage.
"""

import http.client
import os
import time
import urllib.parse

import boto3

NAMESPACE = os.environ["METRIC_NAMESPACE"]
URL = os.environ["CANARY_URL"]
EXPECT_LOCATION = os.environ.get("CANARY_EXPECT_LOCATION", "")
TIMEOUT_S = float(os.environ.get("CANARY_TIMEOUT_S", "10"))

# A browser User-Agent on purpose. apps/web/lib/middleware/utils/detect-bot.ts
# matches a long list of bot UA fragments, and LinkMiddleware rewrites bots to
# the OG proxy page (HTTP 200) instead of redirecting when a link has `proxy`
# enabled. A default python-urllib/botocore UA would make a healthy link look
# broken.
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36"
)

# Suppresses click recording in apps/web/lib/tinybird/record-click.ts without
# changing the redirect itself. Without this the canary writes 43,200 fake
# clicks a month into Tinybird and quietly corrupts the link's analytics.
HEADERS = {
    "User-Agent": UA,
    "dub-no-track": "1",
    "Accept": "text/html,application/xhtml+xml",
}

cw = boto3.client("cloudwatch")


def probe():
    parts = urllib.parse.urlsplit(URL)
    path = parts.path or "/"
    if parts.query:
        path = f"{path}?{parts.query}"

    if parts.scheme == "https":
        conn = http.client.HTTPSConnection(
            parts.hostname, parts.port or 443, timeout=TIMEOUT_S
        )
    else:
        conn = http.client.HTTPConnection(
            parts.hostname, parts.port or 80, timeout=TIMEOUT_S
        )

    started = time.monotonic()
    try:
        conn.request("GET", path, headers=HEADERS)
        res = conn.getresponse()
        # Drain so the latency includes the full response, not just headers.
        res.read()
        elapsed_ms = (time.monotonic() - started) * 1000
        return res.status, res.getheader("Location") or "", elapsed_ms
    finally:
        conn.close()


def handler(event, context):
    failure = None
    latency_ms = None
    status = None
    location = ""

    try:
        status, location, latency_ms = probe()
        if status not in (301, 302, 303, 307, 308):
            failure = f"expected a 3xx, got HTTP {status}"
        elif EXPECT_LOCATION and EXPECT_LOCATION not in location:
            failure = (
                f"redirected to the wrong place: Location={location!r} "
                f"does not contain {EXPECT_LOCATION!r}"
            )
    except Exception as exc:  # noqa: BLE001 - any failure is a failed redirect
        failure = f"{type(exc).__name__}: {exc}"

    ok = failure is None

    data = [
        {
            "MetricName": "RedirectSuccess",
            "Value": 1.0 if ok else 0.0,
            "Unit": "None",
        }
    ]
    # Latency is only published on success. Publishing the latency of a
    # connection that timed out would make the latency alarm fire as a
    # duplicate of the success alarm, and publishing a failure's fast 500
    # would make latency look great during an outage.
    if ok and latency_ms is not None:
        data.append(
            {
                "MetricName": "RedirectLatency",
                "Value": latency_ms,
                "Unit": "Milliseconds",
            }
        )

    cw.put_metric_data(Namespace=NAMESPACE, MetricData=data)

    result = {
        "ok": ok,
        "url": URL,
        "status": status,
        "location": location,
        "latencyMs": round(latency_ms, 1) if latency_ms is not None else None,
        "failure": failure,
    }
    print(result)

    if not ok:
        # Raising also increments AWS/Lambda Errors, which the
        # canary-broken alarm watches — so "the canary itself is failing to
        # run" and "the canary ran and the site is down" stay distinguishable.
        raise RuntimeError(failure)

    return result
PYEOF

ZIP_PATH="${BUILD_DIR}/canary.zip"
(cd "$BUILD_DIR" && zip -q "$ZIP_PATH" canary.py)
note "built $(wc -c < "$ZIP_PATH" | tr -d ' ') bytes (stdlib + boto3 from the runtime, no deps)"

# ---- 3. the function ---------------------------------------------------
step "[3/5] Lambda function"
ENV_VARS="Variables={METRIC_NAMESPACE=${METRIC_NAMESPACE},CANARY_URL=${CANARY_URL},CANARY_EXPECT_LOCATION=${CANARY_EXPECT_LOCATION}}"

if aws lambda get-function --function-name "$FUNCTION_NAME" --region "$AWS_REGION" >/dev/null 2>&1; then
  note "updating existing function"
  run aws lambda update-function-code --function-name "$FUNCTION_NAME" \
    --zip-file "fileb://${ZIP_PATH}" --region "$AWS_REGION" --no-cli-pager
  # update-function-code must finish before update-function-configuration;
  # otherwise the second call gets ResourceConflictException.
  $APPLY && aws lambda wait function-updated --function-name "$FUNCTION_NAME" --region "$AWS_REGION"
  run aws lambda update-function-configuration --function-name "$FUNCTION_NAME" \
    --environment "$ENV_VARS" --timeout 20 --memory-size 128 \
    --region "$AWS_REGION" --no-cli-pager
else
  note "creating ${FUNCTION_NAME}"
  # timeout 20s against a 10s HTTP timeout: enough headroom for a cold start
  # and the PutMetricData call, short enough that a hung run cannot overlap
  # the next minute's invocation.
  # 128 MB is the floor and is ample — one HTTPS request and one API call.
  # No VPC config on purpose: the canary must reach the ALB over the public
  # internet, exactly as a customer does. Putting it in the VPC would test a
  # path no user takes and would mask a DNS or ALB-listener failure.
  run aws lambda create-function --function-name "$FUNCTION_NAME" \
    --runtime python3.12 --handler canary.handler \
    --role "$ROLE_ARN" --zip-file "fileb://${ZIP_PATH}" \
    --environment "$ENV_VARS" --timeout 20 --memory-size 128 \
    --description "Resolves a real short link every minute (DP-11)" \
    --region "$AWS_REGION" --no-cli-pager
fi

# Keep the canary's own logs cheap and bounded — it writes a line a minute
# forever and the default retention is "never expire".
#
# The log group is created by Lambda on the FIRST invocation, so on a fresh
# install it does not exist yet and put-retention-policy returns
# ResourceNotFoundException. Creating it here first makes this work on the
# first run instead of silently leaving retention unset until someone re-runs
# the script; both calls tolerate "already exists" / "not found".
if $APPLY; then
  aws logs create-log-group --log-group-name "/aws/lambda/${FUNCTION_NAME}" \
    --region "$AWS_REGION" >/dev/null 2>&1 || true
  if aws logs put-retention-policy --log-group-name "/aws/lambda/${FUNCTION_NAME}" \
       --retention-in-days 14 --region "$AWS_REGION" >/dev/null 2>&1; then
    note "log retention set to 14 days"
  else
    note "⚠ could not set log retention on /aws/lambda/${FUNCTION_NAME}"
    note "  Not fatal. Set it by hand after the first invocation:"
    note "    aws logs put-retention-policy --log-group-name /aws/lambda/${FUNCTION_NAME} \\"
    note "      --retention-in-days 14 --region ${AWS_REGION}"
  fi
else
  echo "    [dry-run] aws logs create-log-group + put-retention-policy --retention-in-days 14 (/aws/lambda/${FUNCTION_NAME})"
fi

# ---- 4. schedule -------------------------------------------------------
step "[4/5] EventBridge schedule (every minute)"
FUNCTION_ARN="arn:aws:lambda:${AWS_REGION}:${ACCOUNT_ID}:function:${FUNCTION_NAME}"
run aws events put-rule --name "$RULE_NAME" \
  --schedule-expression "rate(1 minute)" \
  --description "Runs ${FUNCTION_NAME} once a minute" \
  --state ENABLED --region "$AWS_REGION" --no-cli-pager

# add-permission is NOT idempotent: it throws ResourceConflictException on a
# statement id that already exists. That is the expected outcome of a re-run,
# so it is tolerated rather than treated as a failure.
if $APPLY; then
  aws lambda add-permission --function-name "$FUNCTION_NAME" \
    --statement-id "${RULE_NAME}-invoke" \
    --action lambda:InvokeFunction --principal events.amazonaws.com \
    --source-arn "arn:aws:events:${AWS_REGION}:${ACCOUNT_ID}:rule/${RULE_NAME}" \
    --region "$AWS_REGION" --no-cli-pager >/dev/null 2>&1 \
    && note "granted EventBridge invoke permission" \
    || note "invoke permission already present"
else
  echo "    [dry-run] aws lambda add-permission --function-name ${FUNCTION_NAME} --principal events.amazonaws.com ..."
fi

run aws events put-targets --rule "$RULE_NAME" \
  --targets "Id=canary,Arn=${FUNCTION_ARN}" \
  --region "$AWS_REGION" --no-cli-pager

# ---- 5. alarms ---------------------------------------------------------
step "[5/5] Alarms"
TOPIC_ARN=$(aws sns list-topics --region "$AWS_REGION" \
  --query "Topics[?ends_with(TopicArn, \`:${SNS_TOPIC_NAME}\`)].TopicArn | [0]" --output text 2>/dev/null || echo None)
if [ -z "$TOPIC_ARN" ] || [ "$TOPIC_ARN" = "None" ]; then
  if $APPLY; then
    echo "    ✗ SNS topic '${SNS_TOPIC_NAME}' does not exist in ${AWS_REGION}."
    echo "      Run ./deploy/aws/setup-monitoring.sh --apply first — it owns the"
    echo "      topic and its subscriptions."
    exit 1
  fi
  TOPIC_ARN="arn:aws:sns:${AWS_REGION}:DRYRUN:${SNS_TOPIC_NAME}"
  note "topic not found (expected in a dry run before setup-monitoring.sh)"
else
  note "paging via ${TOPIC_ARN}"
fi

alarm() {
  run aws cloudwatch put-metric-alarm --region "$AWS_REGION" \
    --alarm-actions "$TOPIC_ARN" --ok-actions "$TOPIC_ARN" \
    --tags "Key=Component,Value=redirect-path" "$@"
}

# --- 5a. the redirect is failing ---------------------------------------
# This is the alarm that matters. 2 failing datapoints out of 3 one-minute
# periods: one failure is a dropped packet or a container restart mid-deploy;
# two inside three minutes is the site. Pages ~3 minutes into a real outage,
# which beats every ALB alarm in setup-monitoring.sh except no-healthy-targets.
#
# Missing data is BREACHING: if the Lambda stops being invoked at all, no
# metric is published and an alarm that treated that as "fine" would go green
# during exactly the failure it exists to catch (monitoring that fails silent).
# The cost of that choice is a false page if EventBridge itself is degraded;
# that is the right trade for the one check that asserts customer impact.
note "${ALARM_PREFIX}-canary-redirect-failing  (success < 1, 2 of 3 x 60s, missing=breaching)"
alarm --alarm-name "${ALARM_PREFIX}-canary-redirect-failing" \
  --alarm-description "The canary short link ${CANARY_URL} is not redirecting correctly. This is customer impact. Check: curl -sSD- -o /dev/null -H 'dub-no-track: 1' ${CANARY_URL} ; then curl -H \"Authorization: Bearer \$CRON_SECRET\" https://partners.spacemarvel.com/api/health/deep" \
  --namespace "$METRIC_NAMESPACE" --metric-name RedirectSuccess \
  --statistic Minimum --period 60 \
  --comparison-operator LessThanThreshold --threshold 1 \
  --evaluation-periods 3 --datapoints-to-alarm 2 \
  --treat-missing-data breaching

# --- 5b. the redirect is slow ------------------------------------------
# 1000 ms, averaged over 5 minutes, for 3 consecutive periods.
#
# Unlike the ALB's TargetResponseTime this metric is redirect-ONLY, so it can
# be tight: a cache-hit redirect is tens of ms and a cache miss is one indexed
# lookup through ps-http-sim. 1s is already an order of magnitude worse than
# healthy, and it includes the Lambda's own DNS + TLS handshake from outside
# the VPC, which is most of the floor. 15 minutes of that is a trend, not a
# blip — this is a "look at it tomorrow" alarm, not a page, which is why the
# window is deliberately long.
note "${ALARM_PREFIX}-canary-redirect-slow  (avg > 1000ms, 3x5min)"
alarm --alarm-name "${ALARM_PREFIX}-canary-redirect-slow" \
  --alarm-description "Short link resolution is averaging over 1s for 15 minutes. Degraded, not down. Check instance CPU, Redis link-cache hit rate, and RDS." \
  --namespace "$METRIC_NAMESPACE" --metric-name RedirectLatency \
  --statistic Average --period 300 \
  --comparison-operator GreaterThanThreshold --threshold 1000 \
  --evaluation-periods 3 --datapoints-to-alarm 3 \
  --treat-missing-data notBreaching

# --- 5c. the canary itself is broken -----------------------------------
# Distinguishes "the site is down" from "the monitor is down". 5a cannot tell
# them apart — both show as missing or zero RedirectSuccess — and an operator
# who cannot tell will eventually assume it is the monitor and ignore it.
# Threshold is >= 3 errors in 5 minutes rather than >= 1, because the handler
# deliberately raises on every failed probe, so a genuine 3-minute outage also
# produces Lambda errors; 3 in 5 minutes with 5a already firing reads as "both",
# and 3 in 5 minutes WITHOUT 5a firing is a packaging or permissions fault.
note "${ALARM_PREFIX}-canary-broken  (>= 3 Lambda errors / 5min)"
alarm --alarm-name "${ALARM_PREFIX}-canary-broken" \
  --alarm-description "The redirect canary Lambda is erroring. If ${ALARM_PREFIX}-canary-redirect-failing is NOT also in ALARM, the monitor is broken rather than the site. Check: aws logs tail /aws/lambda/${FUNCTION_NAME} --since 15m --region ${AWS_REGION}" \
  --namespace AWS/Lambda --metric-name Errors \
  --dimensions "Name=FunctionName,Value=${FUNCTION_NAME}" \
  --statistic Sum --period 300 \
  --comparison-operator GreaterThanOrEqualToThreshold --threshold 3 \
  --evaluation-periods 1 --datapoints-to-alarm 1 \
  --treat-missing-data notBreaching

echo
if $APPLY; then
  echo "✅ Done. Prove it actually works — do not trust a green create:"
  echo
  echo "   1. Run it once by hand and read the result:"
  echo "        aws lambda invoke --function-name ${FUNCTION_NAME} \\"
  echo "          --region ${AWS_REGION} --cli-binary-format raw-in-base64-out \\"
  echo "          --payload '{}' /dev/stdout"
  echo "      Expect ok=true and a 3xx status. A 200 means the link served a"
  echo "      page (not found / password / OG proxy) instead of redirecting."
  echo
  echo "   2. Confirm metrics are landing (wait ~3 minutes first):"
  echo "        aws cloudwatch get-metric-statistics --namespace ${METRIC_NAMESPACE} \\"
  echo "          --metric-name RedirectSuccess --start-time \$(date -u -d '15 min ago' +%FT%TZ) \\"
  echo "          --end-time \$(date -u +%FT%TZ) --period 60 --statistics Minimum \\"
  echo "          --region ${AWS_REGION} --output table"
  echo
  echo "   3. Prove the alarm pages. Break it deliberately for two minutes:"
  echo "        aws lambda update-function-configuration --function-name ${FUNCTION_NAME} \\"
  echo "          --environment 'Variables={METRIC_NAMESPACE=${METRIC_NAMESPACE},CANARY_URL=${CANARY_URL},CANARY_EXPECT_LOCATION=definitely-not-this}' \\"
  echo "          --region ${AWS_REGION}"
  echo "      ...wait for the page, then put CANARY_EXPECT_LOCATION back by"
  echo "      re-running this script with --apply. An alarm nobody has ever"
  echo "      seen fire is not a monitor, it is a hope."
else
  echo "Dry run complete. Re-run with --apply to make these changes."
fi
