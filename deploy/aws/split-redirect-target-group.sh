#!/usr/bin/env bash
# Split the redirect path onto its own ALB target group (DP-11.7).
#
# Today redirect and dashboard share one target group, so TargetResponseTime
# mixes tens-of-ms redirects with multi-second analytics pages and the p99
# alarm in setup-monitoring.sh has to sit at a near-useless 1.5s.
#
# Both target groups register the SAME instance:3000 — the app routes by Host
# header itself (see setup-hostnames.sh), so nothing changes on the box. Only
# the ALB's view splits:
#   host in {partners,portal,admin}.<root>  -> existing (dashboard) target group
#   everything else (customer short-link domains, the default) -> NEW redirect TG
#
# Safe ordering, so there is no window where dashboard traffic lands on the
# wrong group:
#   1. create redirect TG + register the instance, wait until healthy
#   2. add the host rule (priority 10) forwarding to the EXISTING TG (no-op today)
#   3. only then flip the listener default action to the redirect TG
# Rollback: aws elbv2 modify-listener --listener-arn <l> --default-actions
#   Type=forward,TargetGroupArn=<old tg>      (the rule can stay).
#
# After applying:
#   - setup-monitoring.sh scopes alarms to TARGET_GROUP_NAME (default
#     affiliate-app-tg); point it at the dashboard TG and keep its 1.5s alarm there.
#   - run this script's printed alarm (redirect p99 > 0.5s, 3 x 5 min) — it is
#     created here because the target group only exists after step 1.
#
# Usage:
#   ./deploy/aws/split-redirect-target-group.sh            # dry run
#   ./deploy/aws/split-redirect-target-group.sh --apply
#
# Needs: elasticloadbalancing:*, cloudwatch:PutMetricAlarm, sns:ListTopics
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
ROOT_DOMAIN="${ROOT_DOMAIN:-spacemarvel.com}"
ALB_NAME_MATCH="${ALB_NAME_MATCH:-affiliate}"
REDIRECT_TG_NAME="${REDIRECT_TG_NAME:-affiliate-redirect}"
DASHBOARD_HOSTS="${DASHBOARD_HOSTS:-partners.${ROOT_DOMAIN} portal.${ROOT_DOMAIN} admin.${ROOT_DOMAIN}}"
ALARM_PREFIX="${ALARM_PREFIX:-affiliate}"
SNS_TOPIC_NAME="${SNS_TOPIC_NAME:-affiliate-pager}"

APPLY=false; [ "${1:-}" = "--apply" ] && APPLY=true
step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
run() { if $APPLY; then "$@"; else echo "    [dry-run] $*"; fi; }
$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

step "[1/4] Discover ALB, listener, current target group, instance"
ALB_ARN="${ALB_ARN:-$(aws elbv2 describe-load-balancers --region "$AWS_REGION" \
  --query "LoadBalancers[?contains(LoadBalancerName, \`${ALB_NAME_MATCH}\`) && !contains(LoadBalancerName, \`staging\`)].LoadBalancerArn | [0]" --output text 2>/dev/null || echo None)}"
[ -n "$ALB_ARN" ] && [ "$ALB_ARN" != "None" ] || { echo "    ✗ ALB not found. Set ALB_ARN."; exit 1; }
LISTENER_ARN=$(aws elbv2 describe-listeners --load-balancer-arn "$ALB_ARN" --region "$AWS_REGION" \
  --query "Listeners[?Port==\`443\`].ListenerArn | [0]" --output text)
DASH_TG_ARN="${DASH_TG_ARN:-$(aws elbv2 describe-listeners --listener-arns "$LISTENER_ARN" --region "$AWS_REGION" \
  --query "Listeners[0].DefaultActions[0].TargetGroupArn" --output text)}"
VPC_ID=$(aws elbv2 describe-target-groups --target-group-arns "$DASH_TG_ARN" --region "$AWS_REGION" --query "TargetGroups[0].VpcId" --output text)
INSTANCE_ID=$(aws elbv2 describe-target-health --target-group-arn "$DASH_TG_ARN" --region "$AWS_REGION" --query "TargetHealthDescriptions[0].Target.Id" --output text)
HC_PATH=$(aws elbv2 describe-target-groups --target-group-arns "$DASH_TG_ARN" --region "$AWS_REGION" --query "TargetGroups[0].HealthCheckPath" --output text)
note "listener ${LISTENER_ARN}"; note "dashboard tg ${DASH_TG_ARN}"; note "instance ${INSTANCE_ID}"

step "[2/4] Redirect target group ${REDIRECT_TG_NAME}"
REDIRECT_TG_ARN=$(aws elbv2 describe-target-groups --names "$REDIRECT_TG_NAME" --region "$AWS_REGION" --query "TargetGroups[0].TargetGroupArn" --output text 2>/dev/null || echo None)
if [ "$REDIRECT_TG_ARN" = "None" ]; then
  if $APPLY; then
    REDIRECT_TG_ARN=$(aws elbv2 create-target-group --name "$REDIRECT_TG_NAME" --protocol HTTP --port 3000 \
      --vpc-id "$VPC_ID" --health-check-path "$HC_PATH" --region "$AWS_REGION" --query "TargetGroups[0].TargetGroupArn" --output text)
  else
    echo "    [dry-run] aws elbv2 create-target-group --name $REDIRECT_TG_NAME --port 3000 --health-check-path $HC_PATH"
    REDIRECT_TG_ARN="<redirect-tg-arn>"
  fi
fi
run aws elbv2 register-targets --target-group-arn "$REDIRECT_TG_ARN" --targets "Id=${INSTANCE_ID}" --region "$AWS_REGION"
if $APPLY; then
  note "waiting for the instance to be healthy in the new group"
  aws elbv2 wait target-in-service --target-group-arn "$REDIRECT_TG_ARN" --targets "Id=${INSTANCE_ID}" --region "$AWS_REGION"
fi

step "[3/4] Dashboard hosts keep the existing group; everything else -> redirect"
# shellcheck disable=SC2086
run aws elbv2 create-rule --listener-arn "$LISTENER_ARN" --priority 10 \
  --conditions "Field=host-header,Values=$(echo $DASHBOARD_HOSTS | tr ' ' ',')" \
  --actions "Type=forward,TargetGroupArn=${DASH_TG_ARN}" --region "$AWS_REGION"
run aws elbv2 modify-listener --listener-arn "$LISTENER_ARN" \
  --default-actions "Type=forward,TargetGroupArn=${REDIRECT_TG_ARN}" --region "$AWS_REGION"

step "[4/4] Redirect-only latency alarm (p99 > 0.5s)"
TOPIC_ARN=$(aws sns list-topics --region "$AWS_REGION" --query "Topics[?ends_with(TopicArn, \`:${SNS_TOPIC_NAME}\`)].TopicArn | [0]" --output text 2>/dev/null || echo "arn:aws:sns:${AWS_REGION}:DRYRUN:${SNS_TOPIC_NAME}")
ALB_DIM="${ALB_ARN#*:loadbalancer/}"
$APPLY && TG_DIM="targetgroup/${REDIRECT_TG_ARN#*:targetgroup/}" || TG_DIM="targetgroup/${REDIRECT_TG_NAME}/<id>"
run aws cloudwatch put-metric-alarm --region "$AWS_REGION" \
  --alarm-name "${ALARM_PREFIX}-redirect-p99-latency" \
  --alarm-description "Redirect-path p99 above 0.5s for 15 min (own target group, excludes dashboard traffic)." \
  --namespace AWS/ApplicationELB --metric-name TargetResponseTime \
  --dimensions "Name=LoadBalancer,Value=${ALB_DIM}" "Name=TargetGroup,Value=${TG_DIM}" \
  --extended-statistic p99 --period 300 --comparison-operator GreaterThanThreshold --threshold 0.5 \
  --evaluation-periods 3 --datapoints-to-alarm 3 --treat-missing-data notBreaching \
  --alarm-actions "$TOPIC_ARN" --ok-actions "$TOPIC_ARN"
