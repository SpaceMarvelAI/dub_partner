#!/usr/bin/env bash
# CloudWatch alarms + SNS paging for the redirect path (DP-11).
#
# The thing that must not go down is a customer's short link resolving:
# ALB -> the single EC2 instance -> LinkMiddleware -> ps-http-sim -> RDS.
# Everything here watches a different failure mode of that path:
#
#   1. ALB 5xx rate            app is up but erroring (bad deploy, DB down)
#   2. unhealthy target count   the one instance fell out of the target group
#   3. no healthy targets       the target group is empty — total outage
#   4. target response p99      app is serving but degraded
#   5. EC2 instance status      the guest OS is wedged
#   6. EC2 system status        the hypervisor/host failed (auto-recovers)
#
# What this does NOT cover, deliberately: the redirect actually returning the
# right 302. The ALB cannot tell a correct redirect from a 302 to the wrong
# place, and /api/health is shallow by design. That is the canary's job —
# see ./setup-canary.sh, which must be run alongside this.
#
# Idempotent: put-metric-alarm and create-topic are upserts keyed by name, and
# SNS subscribe is a no-op for an endpoint that is already subscribed.
#
# Usage:
#   PAGER_EMAIL=you@example.com ./deploy/aws/setup-monitoring.sh          # dry run
#   PAGER_EMAIL=you@example.com ./deploy/aws/setup-monitoring.sh --apply  # for real
#
# Needs: cloudwatch:PutMetricAlarm/DescribeAlarms, sns:CreateTopic/Subscribe/
#        ListSubscriptionsByTopic, elasticloadbalancing:Describe*, ec2:Describe*
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
# The ALB is SHARED with other apps (never alarm on the whole ALB); alarms are
# scoped to this app's TARGET GROUP via the TargetGroup+LoadBalancer dimensions.
ALB_NAME="${ALB_NAME:-finxi-api-alb}"
TARGET_GROUP_NAME="${TARGET_GROUP_NAME:-affiliate-app-tg}"
SNS_TOPIC_NAME="${SNS_TOPIC_NAME:-affiliate-pager}"
ALARM_PREFIX="${ALARM_PREFIX:-affiliate}"
# Where pages go. Email is the floor; set PAGER_HTTPS_ENDPOINT to a PagerDuty /
# Opsgenie / Slack-relay HTTPS endpoint for anything that actually wakes people.
PAGER_EMAIL="${PAGER_EMAIL:-}"
PAGER_HTTPS_ENDPOINT="${PAGER_HTTPS_ENDPOINT:-}"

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

# ---- 1. discover the resources ----------------------------------------
step "[1/4] Discovering load balancer, target group and instance"

ALB_ARN=$(aws elbv2 describe-load-balancers --names "$ALB_NAME" --region "$AWS_REGION" \
  --query "LoadBalancers[0].LoadBalancerArn" --output text 2>/dev/null || true)
if [ -z "$ALB_ARN" ] || [ "$ALB_ARN" = "None" ]; then
  echo "    ✗ Load balancer '${ALB_NAME}' not found in ${AWS_REGION}."
  echo "      Set ALB_NAME=<name> (see: aws elbv2 describe-load-balancers --region ${AWS_REGION})"
  exit 1
fi

# CloudWatch's LoadBalancer dimension is the ARN suffix "app/<name>/<id>",
# not the ARN and not the name. Same shape for TargetGroup.
ALB_DIM="${ALB_ARN#*:loadbalancer/}"
note "alb      ${ALB_DIM}"

TG_ARN=$(aws elbv2 describe-target-groups --names "$TARGET_GROUP_NAME" --region "$AWS_REGION" \
  --query "TargetGroups[0].TargetGroupArn" --output text 2>/dev/null || true)
if [ -z "$TG_ARN" ] || [ "$TG_ARN" = "None" ]; then
  echo "    ✗ Target group '${TARGET_GROUP_NAME}' not found. Set TARGET_GROUP_NAME=<name> and re-run."
  exit 1
fi
# Strip everything up to and including "targetgroup/", then put the prefix
# back: the dimension value is "targetgroup/<name>/<id>". Trimming at the
# first colon instead would leave the whole account-qualified ARN tail and
# every ALB alarm would silently watch a metric that never reports data.
TG_DIM="targetgroup/${TG_ARN#*:targetgroup/}"
note "tg       ${TG_DIM}"

# The deployment is a SINGLE EC2 instance, so the target group's one
# registered target is the instance to alarm on. Discovering it this way means
# replacing the instance only requires a re-run, not an edit.
INSTANCE_ID="${INSTANCE_ID:-$(aws elbv2 describe-target-health --target-group-arn "$TG_ARN" \
  --region "$AWS_REGION" --query "TargetHealthDescriptions[0].Target.Id" --output text 2>/dev/null || echo None)}"
if [ -z "$INSTANCE_ID" ] || [ "$INSTANCE_ID" = "None" ] || [[ "$INSTANCE_ID" != i-* ]]; then
  echo "    ✗ Could not find a registered EC2 instance in ${TG_DIM}."
  echo "      (got: '${INSTANCE_ID}'). If the target group uses IP targets, set"
  echo "      INSTANCE_ID=i-... explicitly and re-run."
  exit 1
fi
TARGET_COUNT=$(aws elbv2 describe-target-health --target-group-arn "$TG_ARN" \
  --region "$AWS_REGION" --query "length(TargetHealthDescriptions)" --output text 2>/dev/null || echo "?")
note "instance ${INSTANCE_ID} (${TARGET_COUNT} target(s) registered)"
if [ "$TARGET_COUNT" != "1" ]; then
  note "⚠ expected exactly 1 target; thresholds below assume a single instance."
  note "  With N targets, raise the unhealthy-target threshold or alarm on the ratio."
fi

# ---- 2. SNS paging topic ----------------------------------------------
step "[2/4] SNS topic for paging"

TOPIC_ARN=$(aws sns list-topics --region "$AWS_REGION" \
  --query "Topics[?ends_with(TopicArn, \`:${SNS_TOPIC_NAME}\`)].TopicArn | [0]" --output text 2>/dev/null || echo None)
if [ -n "$TOPIC_ARN" ] && [ "$TOPIC_ARN" != "None" ]; then
  note "reusing ${TOPIC_ARN}"
else
  if $APPLY; then
    TOPIC_ARN=$(aws sns create-topic --name "$SNS_TOPIC_NAME" --region "$AWS_REGION" \
      --query TopicArn --output text)
    note "created ${TOPIC_ARN}"
  else
    echo "    [dry-run] aws sns create-topic --name ${SNS_TOPIC_NAME}"
    TOPIC_ARN="arn:aws:sns:${AWS_REGION}:DRYRUN:${SNS_TOPIC_NAME}"
  fi
fi

subscribe() {
  local protocol="$1" endpoint="$2"
  [ -z "$endpoint" ] && return 0
  local existing
  existing=$(aws sns list-subscriptions-by-topic --topic-arn "$TOPIC_ARN" --region "$AWS_REGION" \
    --query "Subscriptions[?Endpoint==\`${endpoint}\`].SubscriptionArn | [0]" --output text 2>/dev/null || echo None)
  if [ -n "$existing" ] && [ "$existing" != "None" ]; then
    note "${protocol} ${endpoint} already subscribed (${existing})"
    # "PendingConfirmation" means the confirmation email was never clicked —
    # the subscription exists but receives nothing. Silent paging failure.
    if [ "$existing" = "PendingConfirmation" ]; then
      note "⚠ NOT CONFIRMED — nothing will be delivered until the confirmation"
      note "  link in the SNS email is clicked. Check the inbox for ${endpoint}."
    fi
    return 0
  fi
  note "subscribing ${protocol}: ${endpoint}"
  run aws sns subscribe --topic-arn "$TOPIC_ARN" --protocol "$protocol" \
    --notification-endpoint "$endpoint" --region "$AWS_REGION"
}

if [ -z "$PAGER_EMAIL" ] && [ -z "$PAGER_HTTPS_ENDPOINT" ]; then
  echo "    ✗ No destination for pages. Alarms would fire into a void."
  echo "      Re-run with PAGER_EMAIL=you@example.com (and optionally"
  echo "      PAGER_HTTPS_ENDPOINT=https://events.pagerduty.com/... for real paging)."
  exit 1
fi
subscribe email "$PAGER_EMAIL"
subscribe https "$PAGER_HTTPS_ENDPOINT"

# ---- 3. alarms ---------------------------------------------------------
step "[3/4] Alarms"

# Every alarm notifies on ALARM *and* on OK. Without --ok-actions you get
# paged for the start of an incident and never told it ended, which trains
# people to ignore the channel.
alarm() {
  run aws cloudwatch put-metric-alarm \
    --region "$AWS_REGION" \
    --alarm-actions "$TOPIC_ARN" \
    --ok-actions "$TOPIC_ARN" \
    --tags "Key=Component,Value=redirect-path" \
    "$@"
}

# --- 3a. ALB 5xx rate ---------------------------------------------------
# A RATE, not a count. A raw count threshold is wrong in both directions here:
# it pages during a traffic spike that is fine, and stays quiet during a total
# outage at 3am when there are only four requests to fail.
#
# The expression is guarded by a request-volume floor:
#   IF(requests >= 10, 100 * target_5xx / requests, 0)
# All series use LoadBalancer+TargetGroup dimensions, so other apps on the shared
# ALB cannot trip it. ponytail: HTTPCode_ELB_5XX_Count has no TargetGroup
# dimension (ALB-wide), so it is deliberately excluded; the no-healthy-targets
# alarm covers the ELB-generated 502/503 case.
# Below 10 requests in the 5-minute window the rate is reported as 0, because
# 1-of-3 requests failing is 33% and means nothing. Those windows are covered
# by the canary instead, which generates its own traffic every minute.
#
# Threshold 2%: the steady-state baseline is 0 — a short link that does not
# exist is a 404, not a 5xx, so bots and scanners do not contribute. 2% leaves
# room for a couple of genuinely unlucky requests without being so loose that
# a half-broken deploy hides under it.
#
# 2 consecutive 5-minute periods (10 min to page): deploy.sh stops and restarts
# the container in place, which 502s for roughly 30-60s on every deploy. One
# period would page on every single deploy; two cannot be filled by a restart.
# That is the cost of a single-instance deployment with no rolling replacement,
# and it is the reason detection of a *total* outage is left to the
# no-healthy-targets alarm (2 min) and the canary (3 min) rather than this one.
note "${ALARM_PREFIX}-alb-5xx-rate  (> 2% of requests, 2x5min, min 10 req/window)"
alarm --alarm-name "${ALARM_PREFIX}-alb-5xx-rate" \
  --alarm-description "ALB 5xx rate above 2% for 10 minutes. Short links are erroring. Check: curl -H \"Authorization: Bearer \$CRON_SECRET\" https://partners.spacemarvel.com/api/health/deep" \
  --comparison-operator GreaterThanThreshold \
  --threshold 2 \
  --evaluation-periods 2 \
  --datapoints-to-alarm 2 \
  --treat-missing-data notBreaching \
  --metrics "[
    {\"Id\":\"tgt5xx\",\"ReturnData\":false,\"MetricStat\":{\"Metric\":{\"Namespace\":\"AWS/ApplicationELB\",\"MetricName\":\"HTTPCode_Target_5XX_Count\",\"Dimensions\":[{\"Name\":\"LoadBalancer\",\"Value\":\"${ALB_DIM}\"},{\"Name\":\"TargetGroup\",\"Value\":\"${TG_DIM}\"}]},\"Period\":300,\"Stat\":\"Sum\"}},
    {\"Id\":\"reqs\",\"ReturnData\":false,\"MetricStat\":{\"Metric\":{\"Namespace\":\"AWS/ApplicationELB\",\"MetricName\":\"RequestCount\",\"Dimensions\":[{\"Name\":\"LoadBalancer\",\"Value\":\"${ALB_DIM}\"},{\"Name\":\"TargetGroup\",\"Value\":\"${TG_DIM}\"}]},\"Period\":300,\"Stat\":\"Sum\"}},
    {\"Id\":\"rate\",\"ReturnData\":true,\"Label\":\"5xx % of requests\",\"Expression\":\"IF(reqs >= 10, 100*FILL(tgt5xx,0)/reqs, 0)\"}
  ]"

# --- 3b. unhealthy target count ----------------------------------------
# One instance, so >= 1 unhealthy is 100% unhealthy. Maximum (not Average) over
# 60s: averaging a 0/1 signal across a 5-minute window dilutes a real 2-minute
# outage into 0.4 and can duck any threshold you pick.
#
# 2 consecutive 1-minute periods: the ALB health check itself needs
# UnhealthyThresholdCount consecutive failures before it marks the target down,
# so by the time this metric reads 1 the instance has already failed several
# checks. Requiring 2 datapoints guards against a single scrape landing mid
# container-restart; page lands ~2-3 min in.
note "${ALARM_PREFIX}-alb-unhealthy-targets  (>= 1 unhealthy, 2x60s)"
alarm --alarm-name "${ALARM_PREFIX}-alb-unhealthy-targets" \
  --alarm-description "The EC2 target is failing ALB health checks. Check: ssh ec2-user@<host> 'docker ps; docker logs --tail 100 affiliate-app'" \
  --namespace AWS/ApplicationELB --metric-name UnHealthyHostCount \
  --dimensions "Name=LoadBalancer,Value=${ALB_DIM}" "Name=TargetGroup,Value=${TG_DIM}" \
  --statistic Maximum --period 60 \
  --comparison-operator GreaterThanOrEqualToThreshold --threshold 1 \
  --evaluation-periods 2 --datapoints-to-alarm 2 \
  --treat-missing-data notBreaching

# --- 3c. no healthy targets --------------------------------------------
# The stronger statement, and the one that actually means "the site is down".
# It exists separately from 3b because the two have different missing-data
# semantics: when a target is DEREGISTERED rather than unhealthy,
# UnHealthyHostCount goes to 0 (not 1) and the site is still down. Here missing
# data is treated as BREACHING — no data about healthy hosts is itself the
# emergency, not an excuse to stay quiet.
note "${ALARM_PREFIX}-alb-no-healthy-targets  (< 1 healthy, 2x60s, missing=breaching)"
alarm --alarm-name "${ALARM_PREFIX}-alb-no-healthy-targets" \
  --alarm-description "ZERO healthy targets behind the ALB — every short link is down. Check the instance is running and the container is up." \
  --namespace AWS/ApplicationELB --metric-name HealthyHostCount \
  --dimensions "Name=LoadBalancer,Value=${ALB_DIM}" "Name=TargetGroup,Value=${TG_DIM}" \
  --statistic Minimum --period 60 \
  --comparison-operator LessThanThreshold --threshold 1 \
  --evaluation-periods 2 --datapoints-to-alarm 2 \
  --treat-missing-data breaching

# --- 3d. target response time p99 --------------------------------------
# Threshold 1.5s on the p99, sustained 15 minutes.
#
# Why not tighter: this target group serves BOTH the redirect path and the
# workspace dashboard, and they share one metric because they share one target
# group. A redirect is tens of milliseconds (Redis link cache, or one indexed
# lookup through ps-http-sim); a dashboard analytics page legitimately takes
# seconds against Tinybird. Any p99 threshold low enough to catch redirect
# degradation would fire constantly on dashboard traffic. So this alarm is
# tuned to catch "the whole instance is struggling" — 1.5s at p99 for 15
# minutes is not normal dashboard traffic, it is CPU starvation, swap, or a
# backed-up DB.
#
# Redirect-specific latency is measured by the canary instead, which times only
# the redirect and alarms at a much tighter 1s. If you later split the redirect
# onto its own target group, drop this threshold to ~0.5s.
#
# 3 periods: latency is noisy; two 5-minute blips are a slow query, three is a
# trend. p99 (not Average) because the mean hides the tail that users notice.
note "${ALARM_PREFIX}-alb-p99-latency  (p99 > 1.5s, 3x5min)"
alarm --alarm-name "${ALARM_PREFIX}-alb-p99-latency" \
  --alarm-description "ALB p99 target response time above 1.5s for 15 minutes — the instance is degraded. Check CPU/memory on the box and slow queries on RDS." \
  --namespace AWS/ApplicationELB --metric-name TargetResponseTime \
  --dimensions "Name=LoadBalancer,Value=${ALB_DIM}" "Name=TargetGroup,Value=${TG_DIM}" \
  --extended-statistic p99 --period 300 \
  --comparison-operator GreaterThanThreshold --threshold 1.5 \
  --evaluation-periods 3 --datapoints-to-alarm 3 \
  --treat-missing-data notBreaching

# --- 3e. EC2 instance status check -------------------------------------
# StatusCheckFailed_Instance = the guest is broken (kernel panic, exhausted
# memory, corrupt filesystem, no network config). AWS cannot fix this for you;
# it needs a human or a reboot. Maximum over 60s, 2 consecutive periods — the
# check runs once a minute and does not flap, so 2 is enough to rule out a
# single missed sample while still paging inside ~3 minutes.
note "${ALARM_PREFIX}-ec2-instance-status  (failed, 2x60s)"
alarm --alarm-name "${ALARM_PREFIX}-ec2-instance-status" \
  --alarm-description "EC2 instance status check failing on ${INSTANCE_ID} — the guest OS is wedged. Usually needs a reboot: aws ec2 reboot-instances --instance-ids ${INSTANCE_ID}" \
  --namespace AWS/EC2 --metric-name StatusCheckFailed_Instance \
  --dimensions "Name=InstanceId,Value=${INSTANCE_ID}" \
  --statistic Maximum --period 60 \
  --comparison-operator GreaterThanOrEqualToThreshold --threshold 1 \
  --evaluation-periods 2 --datapoints-to-alarm 2 \
  --treat-missing-data breaching

# --- 3f. EC2 system status check (with auto-recovery) -------------------
# StatusCheckFailed_System = the underlying AWS host failed. This one AWS *can*
# fix: the arn:aws:automate:...:ec2:recover action migrates the instance to new
# hardware, preserving instance id, private IP and EBS volumes. The Elastic IP
# in deploy.sh survives a recover, so the deployment comes back without the
# DNS or deploy config changing.
#
# Recovery is attached IN ADDITION to the page, never instead of it: the
# instance reboots during recovery, which means the app container restarts and
# someone must confirm it actually came back (docker's --restart unless-stopped
# handles the container, but a human should verify).
note "${ALARM_PREFIX}-ec2-system-status  (failed, 2x60s, + auto-recover)"
run aws cloudwatch put-metric-alarm \
  --region "$AWS_REGION" \
  --alarm-name "${ALARM_PREFIX}-ec2-system-status" \
  --alarm-description "EC2 SYSTEM status check failing on ${INSTANCE_ID} — underlying AWS host failure. Auto-recovery has been triggered; verify the app came back at https://partners.spacemarvel.com" \
  --namespace AWS/EC2 --metric-name StatusCheckFailed_System \
  --dimensions "Name=InstanceId,Value=${INSTANCE_ID}" \
  --statistic Maximum --period 60 \
  --comparison-operator GreaterThanOrEqualToThreshold --threshold 1 \
  --evaluation-periods 2 --datapoints-to-alarm 2 \
  --treat-missing-data breaching \
  --alarm-actions "$TOPIC_ARN" "arn:aws:automate:${AWS_REGION}:ec2:recover" \
  --ok-actions "$TOPIC_ARN" \
  --tags "Key=Component,Value=redirect-path"

# ---- 4. summary --------------------------------------------------------
step "[4/4] Summary"
note "topic:  ${TOPIC_ARN}"
note "alarms: ${ALARM_PREFIX}-{alb-5xx-rate,alb-unhealthy-targets,alb-no-healthy-targets,"
note "        alb-p99-latency,ec2-instance-status,ec2-system-status}"
echo
note "Not covered here, and known gaps:"
note "  * Memory and disk usage are NOT alarmable without the CloudWatch agent"
note "    on the instance. A full disk takes the container down and the only"
note "    symptom these alarms show is 'unhealthy target'."
note "  * RDS has no alarms here; the DB is covered by setup-backups.sh for"
note "    durability, but free-storage and CPU alarms are still worth adding."
note "  * There is no log pipeline: instrumentation.ts wires Axiom but"
note "    AXIOM_TOKEN / AXIOM_DATASET are unset in production, so alarm"
note "    descriptions point at docker logs rather than a query."
note "  * Correctness of the redirect is NOT covered here — run ./setup-canary.sh."

echo
if $APPLY; then
  echo "✅ Done. Verify with:"
  echo "   aws cloudwatch describe-alarms --alarm-name-prefix ${ALARM_PREFIX} --region ${AWS_REGION} \\"
  echo "     --query 'MetricAlarms[].[AlarmName,StateValue,ActionsEnabled]' --output table"
  if [ -n "$PAGER_EMAIL" ]; then
    echo
    echo "   ⚠ Confirm the SNS subscription from the email sent to ${PAGER_EMAIL}."
    echo "     Until it is confirmed, every alarm above fires into a void."
  fi
  echo
  echo "   Then prove paging works end to end (safe, reversible):"
  echo "     aws cloudwatch set-alarm-state --alarm-name ${ALARM_PREFIX}-alb-no-healthy-targets \\"
  echo "       --state-value ALARM --state-reason 'paging test' --region ${AWS_REGION}"
  echo "     (it reverts to its real state at the next evaluation)"
else
  echo "Dry run complete. Re-run with --apply to make these changes."
fi
