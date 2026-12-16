#!/usr/bin/env bash
# Failure alerting + DLQ for the scheduled cron invocations (DP-2.5).
#
# setup-cron-schedules.sh creates the dub-cron-invoker Lambda and one
# EventBridge Scheduler schedule per cron. EventBridge Scheduler invokes the
# Lambda ASYNCHRONOUSLY, so a route returning 500 (the invoker throws) never
# shows up as a Scheduler failure — it is a Lambda async-invocation failure.
# This script makes those failures visible within 15 minutes:
#
#   1. SQS dead-letter queue    every invocation that fails is parked here with
#                               its payload ({"path": ...}) so it can be replayed
#   2. Lambda event-invoke cfg   0 automatic retries (a 600s route re-fired by
#                               Lambda would double-process payouts/stat drains;
#                               replay from the DLQ is a deliberate human act),
#                               OnFailure -> DLQ
#   3. Alarm: invoker Errors     any error in a 5-minute window pages
#   4. Alarm: DLQ not empty      a parked failure that nobody replayed
#   5. Alarm: invoker silent     zero Invocations for 15 min == the schedules
#                               stopped firing (paused group, deleted role,
#                               Scheduler outage). Missing data = breaching.
#
# Pages go to the SNS topic created by setup-monitoring.sh (SNS_TOPIC_NAME).
# Run that first. Idempotent. Dry run by default.
#
# Replay a parked failure:
#   aws sqs receive-message --queue-url <dlq> ; then
#   aws lambda invoke --function-name dub-cron-invoker --payload '{"path":"..."}' \
#     --cli-binary-format raw-in-base64-out /dev/stdout
#
# Usage:
#   ./deploy/aws/setup-cron-alerting.sh            # dry run
#   ./deploy/aws/setup-cron-alerting.sh --apply
#
# Needs: sqs:CreateQueue/GetQueueAttributes, lambda:PutFunctionEventInvokeConfig,
#        iam:PutRolePolicy, cloudwatch:PutMetricAlarm, sns:ListTopics
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
NAME_PREFIX="${NAME_PREFIX:-dub-cron}"
FUNCTION_NAME="${FUNCTION_NAME:-${NAME_PREFIX}-invoker}"
LAMBDA_ROLE_NAME="${LAMBDA_ROLE_NAME:-${NAME_PREFIX}-invoker-role}"
DLQ_NAME="${DLQ_NAME:-${NAME_PREFIX}-dlq}"
SNS_TOPIC_NAME="${SNS_TOPIC_NAME:-affiliate-pager}"
ALARM_PREFIX="${ALARM_PREFIX:-affiliate}"

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true
step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
fail() { echo "    ✗ $1" >&2; exit 1; }
run() { if $APPLY; then "$@"; else echo "    [dry-run] $*"; fi; }
$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

ACCOUNT_ID="${AWS_ACCOUNT_ID:-$(aws sts get-caller-identity --query Account --output text 2>/dev/null || echo "")}"
[ -n "$ACCOUNT_ID" ] || { $APPLY && fail "No AWS credentials."; ACCOUNT_ID="DRYRUN"; }

TOPIC_ARN=$(aws sns list-topics --region "$AWS_REGION" \
  --query "Topics[?ends_with(TopicArn, \`:${SNS_TOPIC_NAME}\`)].TopicArn | [0]" --output text 2>/dev/null || echo None)
if [ -z "$TOPIC_ARN" ] || [ "$TOPIC_ARN" = "None" ]; then
  $APPLY && fail "SNS topic ${SNS_TOPIC_NAME} not found. Run setup-monitoring.sh first."
  TOPIC_ARN="arn:aws:sns:${AWS_REGION}:${ACCOUNT_ID}:${SNS_TOPIC_NAME}"
fi

step "[1/4] Dead-letter queue ${DLQ_NAME}"
DLQ_ARN="arn:aws:sqs:${AWS_REGION}:${ACCOUNT_ID}:${DLQ_NAME}"
# 14 days: long enough to survive a weekend plus an investigation.
run aws sqs create-queue --queue-name "$DLQ_NAME" --region "$AWS_REGION" \
  --attributes MessageRetentionPeriod=1209600,SqsManagedSseEnabled=true

step "[2/4] Lambda failure destination + no auto-retry"
WORKDIR="$(mktemp -d)"; trap 'rm -rf "$WORKDIR"' EXIT
cat > "$WORKDIR/policy.json" <<JSON
{"Version":"2012-10-17","Statement":[
  {"Sid":"CronDlq","Effect":"Allow","Action":["sqs:SendMessage"],"Resource":"${DLQ_ARN}"}]}
JSON
run aws iam put-role-policy --role-name "$LAMBDA_ROLE_NAME" \
  --policy-name "${NAME_PREFIX}-dlq" --policy-document "file://$WORKDIR/policy.json"
run aws lambda put-function-event-invoke-config --function-name "$FUNCTION_NAME" \
  --maximum-retry-attempts 0 --maximum-event-age-in-seconds 21600 \
  --destination-config "{\"OnFailure\":{\"Destination\":\"${DLQ_ARN}\"}}" --region "$AWS_REGION"

alarm() {
  run aws cloudwatch put-metric-alarm --region "$AWS_REGION" \
    --alarm-actions "$TOPIC_ARN" --ok-actions "$TOPIC_ARN" \
    --tags "Key=Component,Value=cron" "$@"
}

step "[3/4] Alarm: invoker errors"
alarm --alarm-name "${ALARM_PREFIX}-cron-errors" \
  --alarm-description "A cron route failed (non-2xx or timeout). Inspect: aws logs tail /aws/lambda/${FUNCTION_NAME} --since 30m ; replay from ${DLQ_NAME}" \
  --namespace AWS/Lambda --metric-name Errors \
  --dimensions "Name=FunctionName,Value=${FUNCTION_NAME}" \
  --statistic Sum --period 300 --evaluation-periods 1 --datapoints-to-alarm 1 \
  --comparison-operator GreaterThanOrEqualToThreshold --threshold 1 \
  --treat-missing-data notBreaching

step "[4/4] Alarms: DLQ backlog, invoker silent"
alarm --alarm-name "${ALARM_PREFIX}-cron-dlq-not-empty" \
  --alarm-description "Failed cron invocations are parked in ${DLQ_NAME} and not yet replayed." \
  --namespace AWS/SQS --metric-name ApproximateNumberOfMessagesVisible \
  --dimensions "Name=QueueName,Value=${DLQ_NAME}" \
  --statistic Maximum --period 300 --evaluation-periods 1 --datapoints-to-alarm 1 \
  --comparison-operator GreaterThanOrEqualToThreshold --threshold 1 \
  --treat-missing-data notBreaching
# Minute-granularity crons exist (queue/retry), so 0 invocations in 15 minutes
# means the fleet is not firing at all. Missing data breaches on purpose.
alarm --alarm-name "${ALARM_PREFIX}-cron-silent" \
  --alarm-description "Zero cron invocations in 15 minutes — schedules paused/deleted or Scheduler cannot invoke the Lambda. Check: aws scheduler list-schedules --group-name ${NAME_PREFIX}" \
  --namespace AWS/Lambda --metric-name Invocations \
  --dimensions "Name=FunctionName,Value=${FUNCTION_NAME}" \
  --statistic Sum --period 300 --evaluation-periods 3 --datapoints-to-alarm 3 \
  --comparison-operator LessThanThreshold --threshold 1 \
  --treat-missing-data breaching

echo; $APPLY && echo "✅ Done. Test: invoke with a bad path and confirm the page + DLQ message." || true
