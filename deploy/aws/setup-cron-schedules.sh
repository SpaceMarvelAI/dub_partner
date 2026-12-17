#!/usr/bin/env bash
# Provision the cron fleet on AWS: one Amazon EventBridge Scheduler schedule per
# kept cron route, each firing an authenticated HTTPS GET at
# https://partners.spacemarvel.com/api/cron/...
#
# apps/web/vercel.json is only ever read by Vercel. On EC2 nothing invokes those
# 25 schedules, so every cron route is dead. This script is what replaces Vercel
# Cron. Which routes are worth scheduling (and why the rest are not) is decided
# in docs/cron-triage.md; KEEP_PATHS below is that document's KEEP column.
#
# ---------------------------------------------------------------------------
# Why a Lambda invoker and not EventBridge API destinations
# ---------------------------------------------------------------------------
# EventBridge Scheduler cannot speak arbitrary HTTP. The three candidates:
#
#   1. Scheduler -> EventBridge API destination.  Rejected on two counts.
#      (a) API destinations impose a hard 5-second response timeout: "EventBridge
#          requests to an API destination endpoint must have a maximum client
#          execution timeout of 5 seconds. If the target endpoint takes longer
#          than 5 seconds to respond, EventBridge times out the request" — and
#          then *retries* it. Our cron routes are declared `maxDuration: 600` in
#          vercel.json and several genuinely run for minutes (stream drains,
#          payout aggregation). Every long run would look like a failure and be
#          re-fired, double-processing work.
#      (b) Scheduler's target list is templated targets plus universal
#          (`arn:aws:scheduler:::aws-sdk:<service>:<action>`) targets; an API
#          destination is an EventBridge *rule* target, not a Scheduler target.
#   2. Scheduler -> universal target.  Universal targets call AWS SDK actions
#      only. There is no SDK action for "GET this URL".
#   3. Scheduler -> Lambda -> HTTPS GET.  Chosen. Lambda's 900s ceiling covers
#      the 600s route budget, the function can hold the request open and report
#      the real status code, and it is one ~60-line zero-dependency function
#      shared by every schedule (the path arrives in the schedule's Input), so
#      adding or removing a cron touches only a schedule, never code.
#
# The function is deliberately NOT attached to the VPC: it talks to the public
# ALB over the internet, and a VPC-attached Lambda without a NAT gateway could
# not reach it at all.
#
# ---------------------------------------------------------------------------
# Secret handling
# ---------------------------------------------------------------------------
# CRON_SECRET is never inlined here and never passed as a Lambda environment
# variable. The script only checks that the parameter exists; the function reads
# it at cold start from SSM Parameter Store (SecureString) — or from Secrets
# Manager if CRON_SECRET_SOURCE=secretsmanager — and caches it for 5 minutes.
# The value must match CRON_SECRET in the app's environment on EC2, because
# apps/web/lib/cron/verify-vercel.ts compares `Authorization: Bearer $CRON_SECRET`
# on every GET.
#
# ---------------------------------------------------------------------------
# Cron syntax
# ---------------------------------------------------------------------------
# vercel.json uses standard 5-field UTC cron. EventBridge Scheduler uses SIX
# fields — `cron(minutes hours day-of-month month day-of-week year)` — and
# rejects an expression in which day-of-month AND day-of-week are both `*`:
# exactly one of the two must be `?`. to_eventbridge_cron() below does that
# rewrite, and the timezone is pinned explicitly with
# --schedule-expression-timezone UTC (Scheduler has no implicit UTC default the
# way Vercel does). Beware for future edits: Scheduler numbers days of the week
# 1=SUN..7=SAT, POSIX cron uses 0=SUN..6=SAT. None of the kept crons pin a
# day-of-week today, so no renumbering is needed yet; the translator refuses an
# expression that constrains both day fields rather than guess.
#
# Schedules are derived from apps/web/vercel.json at run time via jq — only the
# list of kept *paths* lives in this file — so the schedule strings cannot drift
# from the app. Any path in vercel.json that docs/cron-triage.md has not
# classified is reported as a warning.
#
# Idempotent: re-running updates the role, the function and every schedule in
# place rather than creating duplicates.
#
# Usage:
#   ./deploy/aws/setup-cron-schedules.sh            # dry run, prints every change
#   ./deploy/aws/setup-cron-schedules.sh --apply    # actually makes the changes
#
# Needs: iam:*Role/*RolePolicy, lambda:CreateFunction/UpdateFunction*/GetFunction,
#        scheduler:*, ssm:GetParameter (or secretsmanager:GetSecretValue)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
VERCEL_JSON="${VERCEL_JSON:-$REPO_ROOT/apps/web/vercel.json}"

AWS_REGION="${AWS_REGION:-ap-south-1}"
CRON_BASE_URL="${CRON_BASE_URL:-https://partners.spacemarvel.com}"

# Where the Lambda reads CRON_SECRET from. "ssm" (default) or "secretsmanager".
CRON_SECRET_SOURCE="${CRON_SECRET_SOURCE:-ssm}"
CRON_SECRET_SSM_PARAM="${CRON_SECRET_SSM_PARAM:-/dub-partners/CRON_SECRET}"
CRON_SECRET_SECRET_ID="${CRON_SECRET_SECRET_ID:-dub-partners/CRON_SECRET}"

NAME_PREFIX="${NAME_PREFIX:-dub-cron}"
FUNCTION_NAME="${FUNCTION_NAME:-${NAME_PREFIX}-invoker}"
LAMBDA_ROLE_NAME="${LAMBDA_ROLE_NAME:-${NAME_PREFIX}-invoker-role}"
SCHEDULER_ROLE_NAME="${SCHEDULER_ROLE_NAME:-${NAME_PREFIX}-scheduler-role}"
SCHEDULE_GROUP="${SCHEDULE_GROUP:-${NAME_PREFIX}}"
LAMBDA_RUNTIME="${LAMBDA_RUNTIME:-nodejs22.x}"
# Just over the 600s `maxDuration` the cron routes declare in vercel.json.
LAMBDA_TIMEOUT="${LAMBDA_TIMEOUT:-660}"
LAMBDA_MEMORY="${LAMBDA_MEMORY:-256}"
# The invoker spends its life waiting on a socket; cap the blast radius of a
# wedged route so minute-crons cannot pile up unboundedly.
LAMBDA_RESERVED_CONCURRENCY="${LAMBDA_RESERVED_CONCURRENCY:-20}"

# docs/cron-triage.md KEEP column. Everything else in vercel.json is DROP or
# NEEDS-DECISION there; both lists are repeated so drift can be detected.
KEEP_PATHS=(
  /api/cron/email-domains/verify
  /api/cron/streams/send-link-clicked-webhooks
  /api/cron/streams/update-click-stats
  /api/cron/streams/update-workspace-links-usage
  /api/cron/streams/update-partner-stats
  /api/cron/partner-program-summary
  /api/cron/pending-applications-summary
  /api/cron/payouts/aggregate-due-commissions
  /api/cron/payouts/reconcile-amounts
  /api/cron/payouts/reminders/partners
  /api/cron/payouts/reminders/program-owners
  /api/cron/bounties/queue-sync-social-metrics
  /api/cron/sync-redis-resources
  /api/cron/queue/retry
  /api/cron/campaigns/queue-scheduled
  /api/cron/rewards/queue-custom-commissions
  /api/cron/links/rescan
  /api/cron/domains/blocklist-check
)

# DROP (incl. the four deferred in DP-2.7, see docs/cron-triage.md), purely so an
# unclassified new cron stands out.
NOT_SCHEDULED_PATHS=(
  /api/cron/domains/verify
  /api/cron/domains/renewal-reminders
  /api/cron/domains/renewal-payments
  /api/cron/trigger-withdrawal
  /api/cron/trigger-backup
  /api/cron/partner-platforms/website
  /api/cron/trial-emails
  /api/cron/payouts/force-withdrawals
  /api/cron/sitemaps/queue
)

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
fail() { echo "    ✗ $1" >&2; exit 1; }
run() {
  if $APPLY; then
    "$@"
  else
    echo "    [dry-run] $*"
  fi
}
# Read-only probe. Returns non-zero (rather than aborting under `set -e`) when
# the resource is absent OR when there are no credentials, so a dry run on a
# laptop still prints the full plan.
exists() { aws "$@" >/dev/null 2>&1; }

command -v aws >/dev/null || fail "aws CLI not found on PATH."
command -v jq  >/dev/null || fail "jq not found on PATH — it parses apps/web/vercel.json."
[ -f "$VERCEL_JSON" ] || fail "Cannot find $VERCEL_JSON. Set VERCEL_JSON=... and re-run."

ZIP_CMD=""
if command -v zip >/dev/null; then
  ZIP_CMD="zip"
elif command -v python3 >/dev/null; then
  ZIP_CMD="python3"
else
  fail "Need either 'zip' or 'python3' to package the Lambda."
fi

$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

ACCOUNT_ID="${AWS_ACCOUNT_ID:-$(aws sts get-caller-identity --query Account --output text 2>/dev/null || echo "")}"
if [ -z "$ACCOUNT_ID" ]; then
  $APPLY && fail "Could not resolve the AWS account id — are credentials configured?"
  ACCOUNT_ID="DRYRUN-ACCOUNT"
fi

LAMBDA_ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${LAMBDA_ROLE_NAME}"
SCHEDULER_ROLE_ARN="arn:aws:iam::${ACCOUNT_ID}:role/${SCHEDULER_ROLE_NAME}"
FUNCTION_ARN="arn:aws:lambda:${AWS_REGION}:${ACCOUNT_ID}:function:${FUNCTION_NAME}"

if [ "$CRON_SECRET_SOURCE" = "ssm" ]; then
  SECRET_RESOURCE_ARN="arn:aws:ssm:${AWS_REGION}:${ACCOUNT_ID}:parameter${CRON_SECRET_SSM_PARAM}"
  SECRET_ACTION="ssm:GetParameter"
  SECRET_VIA_SERVICE="ssm.${AWS_REGION}.amazonaws.com"
elif [ "$CRON_SECRET_SOURCE" = "secretsmanager" ]; then
  SECRET_RESOURCE_ARN="arn:aws:secretsmanager:${AWS_REGION}:${ACCOUNT_ID}:secret:${CRON_SECRET_SECRET_ID}-*"
  SECRET_ACTION="secretsmanager:GetSecretValue"
  SECRET_VIA_SERVICE="secretsmanager.${AWS_REGION}.amazonaws.com"
else
  fail "CRON_SECRET_SOURCE must be 'ssm' or 'secretsmanager', got '$CRON_SECRET_SOURCE'."
fi

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

# ---- 0. translate vercel.json schedules --------------------------------
# 5-field UTC cron -> EventBridge Scheduler's 6-field cron(). See the header.
to_eventbridge_cron() {
  local expr="$1" m h dom mon dow extra
  # shellcheck disable=SC2086
  read -r m h dom mon dow extra <<< "$expr"
  [ -n "${dow:-}" ] || fail "Not a 5-field cron expression: '$expr'"
  [ -z "${extra:-}" ] || fail "Expected 5 cron fields, got more: '$expr'"

  if [ "$dom" = "*" ] && [ "$dow" = "*" ]; then
    dow="?"                       # both unconstrained -> blank out day-of-week
  elif [ "$dom" = "*" ]; then
    dom="?"                       # day-of-week constrains -> blank day-of-month
  elif [ "$dow" = "*" ]; then
    dow="?"                       # day-of-month constrains -> blank day-of-week
  else
    fail "'$expr' constrains both day-of-month and day-of-week; EventBridge Scheduler cannot express that. Split it into two schedules."
  fi

  echo "cron($m $h $dom $mon $dow *)"
}

step "[1/6] Schedules from $(basename "$VERCEL_JSON")"
ALL_PATHS=()
while IFS= read -r p; do ALL_PATHS+=("$p"); done < <(jq -r '.crons[].path' "$VERCEL_JSON")
note "${#ALL_PATHS[@]} cron entries declared, ${#KEEP_PATHS[@]} kept (see docs/cron-triage.md)"

# Warn about anything upstream added that nobody has triaged.
for p in "${ALL_PATHS[@]}"; do
  known=false
  for k in "${KEEP_PATHS[@]}" "${NOT_SCHEDULED_PATHS[@]}"; do
    [ "$p" = "$k" ] && { known=true; break; }
  done
  $known || note "⚠ UNTRIAGED: $p is in vercel.json but not in docs/cron-triage.md — classify it."
done

SCHED_NAMES=(); SCHED_EXPRS=(); SCHED_PATHS=()
for p in "${KEEP_PATHS[@]}"; do
  raw=$(jq -r --arg p "$p" '.crons[] | select(.path == $p) | .schedule' "$VERCEL_JSON")
  [ -n "$raw" ] && [ "$raw" != "null" ] \
    || fail "'$p' is in KEEP_PATHS but no longer in $VERCEL_JSON. Re-triage it and update KEEP_PATHS."
  eb=$(to_eventbridge_cron "$raw")
  # /api/cron/payouts/reminders/partners -> dub-cron-payouts-reminders-partners
  name="${NAME_PREFIX}-$(printf '%s' "${p#/api/cron/}" | tr '/' '-')"
  [ "${#name}" -le 64 ] || fail "Schedule name '$name' exceeds EventBridge's 64-character limit."
  SCHED_NAMES+=("$name"); SCHED_EXPRS+=("$eb"); SCHED_PATHS+=("$p")
  note "$(printf '%-46s %-22s -> %s' "$p" "$raw" "$eb")"
done

# ---- 2. the secret ------------------------------------------------------
step "[2/6] CRON_SECRET in ${CRON_SECRET_SOURCE}"
# Only ever checked for existence — the value is never read, printed or passed
# through this script.
if [ "$CRON_SECRET_SOURCE" = "ssm" ]; then
  if exists aws ssm get-parameter --name "$CRON_SECRET_SSM_PARAM" --region "$AWS_REGION"; then
    note "✓ $CRON_SECRET_SSM_PARAM exists"
  else
    note "not found (or unreadable) — create it once with:"
    note "    aws ssm put-parameter --name $CRON_SECRET_SSM_PARAM --type SecureString --value \"\$CRON_SECRET\" --region $AWS_REGION"
    $APPLY && fail "Create the parameter first; it must match CRON_SECRET in the app's environment on EC2."
  fi
else
  if exists aws secretsmanager describe-secret --secret-id "$CRON_SECRET_SECRET_ID" --region "$AWS_REGION"; then
    note "✓ $CRON_SECRET_SECRET_ID exists"
  else
    note "not found (or unreadable) — create it once with:"
    note "    aws secretsmanager create-secret --name $CRON_SECRET_SECRET_ID --secret-string \"\$CRON_SECRET\" --region $AWS_REGION"
    $APPLY && fail "Create the secret first; it must match CRON_SECRET in the app's environment on EC2."
  fi
fi

# ---- 3. IAM role for the invoker ---------------------------------------
step "[3/6] IAM role ${LAMBDA_ROLE_NAME}"
cat > "$WORKDIR/lambda-trust.json" <<JSON
{"Version":"2012-10-17","Statement":[
  {"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}
JSON
cat > "$WORKDIR/lambda-policy.json" <<JSON
{"Version":"2012-10-17","Statement":[
  {"Sid":"Logs","Effect":"Allow",
   "Action":["logs:CreateLogGroup","logs:CreateLogStream","logs:PutLogEvents"],
   "Resource":"arn:aws:logs:${AWS_REGION}:${ACCOUNT_ID}:log-group:/aws/lambda/${FUNCTION_NAME}:*"},
  {"Sid":"ReadCronSecret","Effect":"Allow",
   "Action":["${SECRET_ACTION}"],
   "Resource":"${SECRET_RESOURCE_ARN}"},
  {"Sid":"DecryptCronSecret","Effect":"Allow",
   "Action":["kms:Decrypt"],"Resource":"*",
   "Condition":{"StringEquals":{"kms:ViaService":"${SECRET_VIA_SERVICE}"}}}]}
JSON

if exists aws iam get-role --role-name "$LAMBDA_ROLE_NAME"; then
  note "role exists — refreshing its inline policy"
else
  note "creating role"
  run aws iam create-role --role-name "$LAMBDA_ROLE_NAME" \
    --assume-role-policy-document "file://$WORKDIR/lambda-trust.json" \
    --description "Invokes dub cron routes over HTTPS"
fi
run aws iam put-role-policy --role-name "$LAMBDA_ROLE_NAME" \
  --policy-name "${NAME_PREFIX}-invoker" \
  --policy-document "file://$WORKDIR/lambda-policy.json"

# ---- 4. the invoker function -------------------------------------------
step "[4/6] Lambda ${FUNCTION_NAME}"
mkdir -p "$WORKDIR/fn"
cat > "$WORKDIR/fn/index.mjs" <<'JS'
// dub cron invoker. Fired by EventBridge Scheduler with {"path":"/api/cron/..."}
// and performs the authenticated GET that Vercel Cron used to perform.
//
// The AWS SDK v3 clients used here ship with the managed Node.js runtime; no
// bundled dependencies, so the deployment package is this single file.
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from "@aws-sdk/client-secrets-manager";

const BASE_URL = process.env.CRON_BASE_URL;
const SOURCE = process.env.CRON_SECRET_SOURCE ?? "ssm";
const SSM_PARAM = process.env.CRON_SECRET_SSM_PARAM;
const SECRET_ID = process.env.CRON_SECRET_SECRET_ID;
const REQUEST_TIMEOUT_MS = Number(process.env.CRON_REQUEST_TIMEOUT_MS ?? 630000);
const SECRET_TTL_MS = 5 * 60 * 1000;

let cached = { value: null, at: 0 };

async function getSecret() {
  if (cached.value && Date.now() - cached.at < SECRET_TTL_MS) return cached.value;

  let value;
  if (SOURCE === "secretsmanager") {
    const res = await new SecretsManagerClient({}).send(
      new GetSecretValueCommand({ SecretId: SECRET_ID }),
    );
    value = res.SecretString;
  } else {
    const res = await new SSMClient({}).send(
      new GetParameterCommand({ Name: SSM_PARAM, WithDecryption: true }),
    );
    value = res.Parameter?.Value;
  }
  if (!value) throw new Error(`CRON_SECRET is empty in ${SOURCE}`);

  cached = { value, at: Date.now() };
  return value;
}

export const handler = async (event) => {
  const path = event?.path;
  // The path only ever comes from a schedule we created, but validate anyway so
  // a mis-edited schedule cannot point the bearer token at an arbitrary route.
  if (typeof path !== "string" || !path.startsWith("/api/cron/")) {
    throw new Error(`Invalid event.path: ${JSON.stringify(path)}`);
  }

  const url = `${BASE_URL}${path}`;
  const secret = await getSecret();
  const startedAt = Date.now();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: {
        authorization: `Bearer ${secret}`,
        "user-agent": "dub-cron-invoker",
      },
      // A redirect would silently drop the Authorization header; surface it.
      redirect: "manual",
      signal: controller.signal,
    });
  } catch (err) {
    throw new Error(`GET ${path} failed after ${Date.now() - startedAt}ms: ${err.message}`);
  } finally {
    clearTimeout(timer);
  }

  const body = (await res.text()).slice(0, 1000);
  const ms = Date.now() - startedAt;

  if (!res.ok) {
    throw new Error(`GET ${path} -> ${res.status} in ${ms}ms: ${body}`);
  }

  console.log(`GET ${path} -> ${res.status} in ${ms}ms: ${body}`);
  return { path, status: res.status, durationMs: ms };
};
JS

if [ "$ZIP_CMD" = "zip" ]; then
  (cd "$WORKDIR/fn" && zip -q -X "$WORKDIR/fn.zip" index.mjs)
else
  python3 -c 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED); z.write(sys.argv[2],"index.mjs"); z.close()' \
    "$WORKDIR/fn.zip" "$WORKDIR/fn/index.mjs"
fi
note "packaged index.mjs ($(wc -c < "$WORKDIR/fn.zip") bytes)"

LAMBDA_ENV="Variables={CRON_BASE_URL=${CRON_BASE_URL},CRON_SECRET_SOURCE=${CRON_SECRET_SOURCE},CRON_SECRET_SSM_PARAM=${CRON_SECRET_SSM_PARAM},CRON_SECRET_SECRET_ID=${CRON_SECRET_SECRET_ID}}"

if exists aws lambda get-function --function-name "$FUNCTION_NAME" --region "$AWS_REGION"; then
  note "function exists — updating code and configuration"
  run aws lambda update-function-code --function-name "$FUNCTION_NAME" \
    --zip-file "fileb://$WORKDIR/fn.zip" --region "$AWS_REGION" --publish
  if $APPLY; then
    aws lambda wait function-updated --function-name "$FUNCTION_NAME" --region "$AWS_REGION"
  fi
  run aws lambda update-function-configuration --function-name "$FUNCTION_NAME" \
    --runtime "$LAMBDA_RUNTIME" --handler index.handler --role "$LAMBDA_ROLE_ARN" \
    --timeout "$LAMBDA_TIMEOUT" --memory-size "$LAMBDA_MEMORY" \
    --environment "$LAMBDA_ENV" --region "$AWS_REGION"
else
  note "creating function (runtime $LAMBDA_RUNTIME, timeout ${LAMBDA_TIMEOUT}s)"
  # A brand-new role is not immediately usable by Lambda; retry past the
  # "cannot be assumed" window instead of failing the whole run.
  if $APPLY; then
    for attempt in 1 2 3 4 5 6; do
      if aws lambda create-function --function-name "$FUNCTION_NAME" \
          --runtime "$LAMBDA_RUNTIME" --handler index.handler --role "$LAMBDA_ROLE_ARN" \
          --timeout "$LAMBDA_TIMEOUT" --memory-size "$LAMBDA_MEMORY" \
          --environment "$LAMBDA_ENV" --zip-file "fileb://$WORKDIR/fn.zip" \
          --region "$AWS_REGION" >/dev/null 2>"$WORKDIR/err"; then
        break
      fi
      [ "$attempt" = 6 ] && { cat "$WORKDIR/err" >&2; fail "create-function failed after 6 attempts."; }
      note "role not assumable yet (attempt $attempt) — retrying in 10s"
      sleep 10
    done
  else
    echo "    [dry-run] aws lambda create-function --function-name $FUNCTION_NAME --runtime $LAMBDA_RUNTIME --handler index.handler --role $LAMBDA_ROLE_ARN --timeout $LAMBDA_TIMEOUT --zip-file fileb://<package>"
  fi
fi

run aws lambda put-function-concurrency --function-name "$FUNCTION_NAME" \
  --reserved-concurrent-executions "$LAMBDA_RESERVED_CONCURRENCY" --region "$AWS_REGION"

# ---- 5. IAM role for Scheduler -----------------------------------------
step "[5/6] IAM role ${SCHEDULER_ROLE_NAME}"
# SourceAccount pins the role to this account's schedules (confused-deputy).
cat > "$WORKDIR/scheduler-trust.json" <<JSON
{"Version":"2012-10-17","Statement":[
  {"Effect":"Allow","Principal":{"Service":"scheduler.amazonaws.com"},"Action":"sts:AssumeRole",
   "Condition":{"StringEquals":{"aws:SourceAccount":"${ACCOUNT_ID}"}}}]}
JSON
cat > "$WORKDIR/scheduler-policy.json" <<JSON
{"Version":"2012-10-17","Statement":[
  {"Effect":"Allow","Action":["lambda:InvokeFunction"],
   "Resource":["${FUNCTION_ARN}","${FUNCTION_ARN}:*"]}]}
JSON

if exists aws iam get-role --role-name "$SCHEDULER_ROLE_NAME"; then
  note "role exists — refreshing its inline policy"
else
  note "creating role"
  run aws iam create-role --role-name "$SCHEDULER_ROLE_NAME" \
    --assume-role-policy-document "file://$WORKDIR/scheduler-trust.json" \
    --description "Lets EventBridge Scheduler invoke ${FUNCTION_NAME}"
fi
run aws iam put-role-policy --role-name "$SCHEDULER_ROLE_NAME" \
  --policy-name "${NAME_PREFIX}-invoke" \
  --policy-document "file://$WORKDIR/scheduler-policy.json"

# ---- 6. the schedules ---------------------------------------------------
step "[6/6] EventBridge Scheduler schedules (group ${SCHEDULE_GROUP})"
if exists aws scheduler get-schedule-group --name "$SCHEDULE_GROUP" --region "$AWS_REGION"; then
  note "group exists"
else
  note "creating group"
  run aws scheduler create-schedule-group --name "$SCHEDULE_GROUP" --region "$AWS_REGION"
fi

for i in "${!SCHED_NAMES[@]}"; do
  name="${SCHED_NAMES[$i]}"; expr="${SCHED_EXPRS[$i]}"; path="${SCHED_PATHS[$i]}"

  # Minute-granularity crons: no retries — the next run is a minute away and a
  # retry would overlap it. Everything else gets a couple of tries within an
  # hour. MaximumEventAgeInSeconds must be >= 60.
  if [[ "$expr" == cron\(\** ]]; then
    retries=0; max_age=60
  else
    retries=2; max_age=3600
  fi

  target=$(jq -nc \
    --arg arn "$FUNCTION_ARN" \
    --arg role "$SCHEDULER_ROLE_ARN" \
    --arg input "$(jq -nc --arg p "$path" '{path:$p}')" \
    --argjson retries "$retries" \
    --argjson age "$max_age" \
    '{Arn:$arn,RoleArn:$role,Input:$input,RetryPolicy:{MaximumRetryAttempts:$retries,MaximumEventAgeInSeconds:$age}}')

  if exists aws scheduler get-schedule --name "$name" --group-name "$SCHEDULE_GROUP" --region "$AWS_REGION"; then
    verb="update-schedule"; note "update $name  $expr"
  else
    verb="create-schedule"; note "create $name  $expr"
  fi

  # create-schedule and update-schedule take identical arguments, and update is
  # a full replacement — so re-running converges rather than duplicating.
  run aws scheduler "$verb" \
    --name "$name" \
    --group-name "$SCHEDULE_GROUP" \
    --schedule-expression "$expr" \
    --schedule-expression-timezone UTC \
    --flexible-time-window '{"Mode":"OFF"}' \
    --state ENABLED \
    --description "GET ${CRON_BASE_URL}${path}" \
    --target "$target" \
    --region "$AWS_REGION"
done

echo
if $APPLY; then
  echo "✅ Done — ${#SCHED_NAMES[@]} schedules in group ${SCHEDULE_GROUP}."
  echo
  echo "Verify:"
  echo "  aws scheduler list-schedules --group-name ${SCHEDULE_GROUP} --region ${AWS_REGION}"
  echo "  aws lambda invoke --function-name ${FUNCTION_NAME} --region ${AWS_REGION} \\"
  echo "    --payload '{\"path\":\"/api/cron/queue/retry\"}' --cli-binary-format raw-in-base64-out /dev/stdout"
  echo "  aws logs tail /aws/lambda/${FUNCTION_NAME} --follow --region ${AWS_REGION}"
  echo
  echo "Pause everything without deleting it:"
  echo "  aws scheduler list-schedules --group-name ${SCHEDULE_GROUP} --region ${AWS_REGION} \\"
  echo "    --query 'Schedules[].Name' --output text | xargs -n1 -I{} \\"
  echo "    aws scheduler update-schedule --name {} --group-name ${SCHEDULE_GROUP} --state DISABLED ..."
else
  echo "Dry run complete — ${#SCHED_NAMES[@]} schedules planned. Re-run with --apply to make these changes."
fi
