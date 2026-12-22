#!/usr/bin/env bash
# RDS saturation alarms: storage, CPU, connections (DP-11.6).
# setup-backups.sh covers durability (backups/PITR); setup-monitoring.sh covers
# ALB + EC2. Nothing watched the database filling up or running out of
# connections — the usual way it actually goes down. Pages via the same SNS
# topic as setup-monitoring.sh (run that first). Idempotent; dry run by default.
#
#   storage      FreeStorageSpace < 20% of allocated (2 x 5 min). Disk-full on
#                RDS MySQL makes the instance read-only/storage-full: an outage.
#   cpu          CPUUtilization > 80% for 15 min (3 x 5 min). Sustained, not a
#                spike; credit-based classes (t3) also fall off a cliff when
#                CPUCreditBalance hits 0, so that is alarmed too.
#   connections  DatabaseConnections > 80% of DB_MAX_CONNECTIONS (2 x 5 min).
#                MySQL's max_connections is a parameter-group value that scales
#                with instance memory; read it with
#                  aws rds describe-db-parameters --db-parameter-group-name <pg> \
#                    --query "Parameters[?ParameterName=='max_connections']"
#                and pass it. Default is a conservative guess for db.t3.small.
#
# Usage:
#   ./deploy/aws/setup-rds-alarms.sh            # dry run
#   DB_INSTANCE_ID=affiliate-prod ./deploy/aws/setup-rds-alarms.sh --apply
#
# Needs: rds:DescribeDBInstances, cloudwatch:PutMetricAlarm, sns:ListTopics
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
DB_NAME_MATCH="${DB_NAME_MATCH:-affiliate}"
SNS_TOPIC_NAME="${SNS_TOPIC_NAME:-affiliate-pager}"
ALARM_PREFIX="${ALARM_PREFIX:-affiliate}"
DB_MAX_CONNECTIONS="${DB_MAX_CONNECTIONS:-150}"

APPLY=false; [ "${1:-}" = "--apply" ] && APPLY=true
step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
run() { if $APPLY; then "$@"; else echo "    [dry-run] $*"; fi; }
$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

step "Discovering the instance and paging topic"
DB_INSTANCE_ID="${DB_INSTANCE_ID:-$(aws rds describe-db-instances --region "$AWS_REGION" \
  --query "DBInstances[?contains(DBInstanceIdentifier, \`${DB_NAME_MATCH}\`) && !contains(DBInstanceIdentifier, \`staging\`)].DBInstanceIdentifier | [0]" \
  --output text 2>/dev/null || echo None)}"
[ -n "$DB_INSTANCE_ID" ] && [ "$DB_INSTANCE_ID" != "None" ] || { echo "    ✗ No DB found. Set DB_INSTANCE_ID=..."; exit 1; }
ALLOC_GB=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" --region "$AWS_REGION" \
  --query "DBInstances[0].AllocatedStorage" --output text 2>/dev/null || echo "")
[ -n "$ALLOC_GB" ] && [ "$ALLOC_GB" != "None" ] || { echo "    ✗ Cannot read AllocatedStorage for ${DB_INSTANCE_ID}."; exit 1; }
FREE_BYTES=$(( ALLOC_GB * 1073741824 / 5 ))   # 20% of allocated
note "instance ${DB_INSTANCE_ID}: ${ALLOC_GB} GB allocated -> storage alarm at < ${FREE_BYTES} bytes free; max_connections assumed ${DB_MAX_CONNECTIONS}"
TOPIC_ARN=$(aws sns list-topics --region "$AWS_REGION" \
  --query "Topics[?ends_with(TopicArn, \`:${SNS_TOPIC_NAME}\`)].TopicArn | [0]" --output text 2>/dev/null || echo None)
if [ -z "$TOPIC_ARN" ] || [ "$TOPIC_ARN" = "None" ]; then
  $APPLY && { echo "    ✗ SNS topic ${SNS_TOPIC_NAME} missing — run setup-monitoring.sh first."; exit 1; }
  TOPIC_ARN="arn:aws:sns:${AWS_REGION}:DRYRUN:${SNS_TOPIC_NAME}"
fi

alarm() {
  run aws cloudwatch put-metric-alarm --region "$AWS_REGION" \
    --alarm-actions "$TOPIC_ARN" --ok-actions "$TOPIC_ARN" \
    --namespace AWS/RDS --dimensions "Name=DBInstanceIdentifier,Value=${DB_INSTANCE_ID}" \
    --period 300 --treat-missing-data breaching --tags "Key=Component,Value=rds" "$@"
}

step "Alarms"
alarm --alarm-name "${ALARM_PREFIX}-rds-free-storage" \
  --alarm-description "RDS free storage under 20%. Raise AllocatedStorage (aws rds modify-db-instance --allocated-storage N --apply-immediately) or enable storage autoscaling." \
  --metric-name FreeStorageSpace --statistic Minimum \
  --comparison-operator LessThanThreshold --threshold "$FREE_BYTES" \
  --evaluation-periods 2 --datapoints-to-alarm 2
alarm --alarm-name "${ALARM_PREFIX}-rds-cpu-high" \
  --alarm-description "RDS CPU above 80% for 15 minutes. Check slow queries / Performance Insights; consider a larger class." \
  --metric-name CPUUtilization --statistic Average \
  --comparison-operator GreaterThanThreshold --threshold 80 \
  --evaluation-periods 3 --datapoints-to-alarm 3
alarm --alarm-name "${ALARM_PREFIX}-rds-connections-high" \
  --alarm-description "RDS connections above 80% of max_connections (${DB_MAX_CONNECTIONS}). Look for leaked/unpooled connections before raising the limit." \
  --metric-name DatabaseConnections --statistic Maximum \
  --comparison-operator GreaterThanThreshold --threshold $(( DB_MAX_CONNECTIONS * 8 / 10 )) \
  --evaluation-periods 2 --datapoints-to-alarm 2
# Burstable classes only: no metric is published for m/r classes, and missing
# data would then breach, so skip it unless the class is t-family.
CLASS=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" --region "$AWS_REGION" --query "DBInstances[0].DBInstanceClass" --output text 2>/dev/null || echo "")
if [[ "$CLASS" == db.t* ]] || ! $APPLY; then
  alarm --alarm-name "${ALARM_PREFIX}-rds-cpu-credits-low" \
    --alarm-description "RDS CPU credit balance near zero — the burstable instance is about to be throttled." \
    --metric-name CPUCreditBalance --statistic Minimum \
    --comparison-operator LessThanThreshold --threshold 20 \
    --evaluation-periods 2 --datapoints-to-alarm 2
fi
$APPLY && echo "✅ Done." || true
