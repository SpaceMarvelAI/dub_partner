#!/usr/bin/env bash
# RDS backups, point-in-time recovery, and a MEASURED restore drill (DP-12).
#
# Context: this deployment's data lives in one RDS MySQL instance, reached by
# the app through the ps-http-sim proxy on the ps-net docker network (see
# deploy/deploy.sh). Before this script there was no verified backup at all —
# apps/web/app/(ee)/api/cron/trigger-backup/route.ts called PlanetScale's API
# for Dub's own organisation, which never touched this data and whose green
# cron runs read as "backups exist". That route is now an inert 410.
#
# Two modes:
#   (default)  configure automated backups, PITR, long-term retention, alarms
#   --drill    actually restore into a scratch instance, measure RTO and RPO,
#              verify the data, then tear the scratch instance down
#
# The drill is the point. Configuration alone proves nothing — DP-12 asks for
# a restore that has been performed and timed, not for a retention setting.
#
# Usage:
#   ./deploy/aws/setup-backups.sh                  # dry run of the config
#   ./deploy/aws/setup-backups.sh --apply          # configure for real
#   ./deploy/aws/setup-backups.sh --drill          # dry run of the drill
#   ./deploy/aws/setup-backups.sh --drill --apply  # RUN the restore drill
#
# Needs: rds:DescribeDBInstances/ModifyDBInstance/RestoreDBInstanceToPointInTime/
#        DeleteDBInstance, backup:*, iam:CreateRole/AttachRolePolicy/PassRole,
#        cloudwatch:PutMetricAlarm, sns:ListTopics
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
# Substring used to find the DB when DB_INSTANCE_ID isn't given — same
# discovery convention as setup-hostnames.sh / setup-monitoring.sh.
DB_NAME_MATCH="${DB_NAME_MATCH:-affiliate}"

# 14 days, not RDS's 7-day default and not the 35-day maximum.
#
# 7 is sized for "the instance died" — a failure you notice in minutes. The
# failure this deployment is actually exposed to is logical: deploy.sh applies
# schema changes with `pnpm prisma:push`, by hand, and that command can drop
# columns. A bad push on a Friday that nobody notices until people are back
# the following week is outside a 7-day window. 14 covers a full working week
# plus the weekend either side of it.
#
# Not 35 (the maximum) because backup storage past the instance's allocated
# size is billed per GB-month and scales with daily change rate; 14 days is
# where the marginal day stops buying a plausible scenario. Long-tail
# retention is handled by the AWS Backup plan below instead, which keeps
# monthly points for a year at a fraction of the cost of 35 days of PITR.
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

# 20:00-20:30 UTC = 01:30-02:00 IST. Lowest-traffic window for an
# India-facing affiliate platform. The snapshot is I/O-intensive on
# single-AZ instances, so it should not land during business hours.
BACKUP_WINDOW="${BACKUP_WINDOW:-20:00-20:30}"
# Sunday 21:00-22:00 UTC. AWS requires the maintenance window not to overlap
# the backup window; this sits half an hour after it, on the quietest day.
MAINTENANCE_WINDOW="${MAINTENANCE_WINDOW:-sun:21:00-sun:22:00}"

BACKUP_VAULT="${BACKUP_VAULT:-affiliate-backup-vault}"
BACKUP_PLAN_NAME="${BACKUP_PLAN_NAME:-affiliate-long-term}"
BACKUP_ROLE_NAME="${BACKUP_ROLE_NAME:-AWSBackupDefaultServiceRole}"
ALARM_PREFIX="${ALARM_PREFIX:-affiliate}"
SNS_TOPIC_NAME="${SNS_TOPIC_NAME:-affiliate-pager}"

# Drill settings.
DRILL_SUFFIX="${DRILL_SUFFIX:-drill-$(date -u +%Y%m%d-%H%M)}"
# Defaults to the SOURCE instance's class, set after discovery. Restoring onto
# a smaller class would produce a cheaper but dishonest RTO: transaction-log
# replay is CPU-bound, so a db.t4g.micro drill would understate recovery time
# for a db.t4g.medium production instance. Override only if you accept that.
DRILL_INSTANCE_CLASS="${DRILL_INSTANCE_CLASS:-}"
# Verification runs from the EC2 box because RDS is not publicly reachable.
EC2_HOST="${EC2_HOST:-13.205.153.233}"
EC2_USER="${EC2_USER:-ec2-user}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/dub-partner-deploy-key.pem}"

APPLY=false
DRILL=false
for arg in "$@"; do
  case "$arg" in
    --apply) APPLY=true ;;
    --drill) DRILL=true ;;
    *) echo "unknown argument: $arg (expected --apply and/or --drill)"; exit 1 ;;
  esac
done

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

# ---- discover the instance (both modes need it) ------------------------
step "Discovering the RDS instance"
DB_INSTANCE_ID="${DB_INSTANCE_ID:-$(aws rds describe-db-instances --region "$AWS_REGION" \
  --query "DBInstances[?contains(DBInstanceIdentifier, \`${DB_NAME_MATCH}\`)].DBInstanceIdentifier | [0]" \
  --output text 2>/dev/null || echo None)}"
if [ -z "$DB_INSTANCE_ID" ] || [ "$DB_INSTANCE_ID" = "None" ]; then
  echo "    ✗ No RDS instance matching '${DB_NAME_MATCH}' in ${AWS_REGION}."
  echo "      List them with:  aws rds describe-db-instances --region ${AWS_REGION} \\"
  echo "        --query 'DBInstances[].DBInstanceIdentifier' --output table"
  echo "      Then re-run with DB_INSTANCE_ID=<id>."
  exit 1
fi

# Captured first rather than piped straight into `read`: on an auth or
# permissions failure the aws call prints nothing to stdout, `read` hits EOF
# and returns non-zero, and `set -e` would abort here with no explanation at
# all. Checking the capture turns that into a message someone can act on.
DB_FACTS=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" --region "$AWS_REGION" \
  --query "DBInstances[0].[DBInstanceArn,DBInstanceClass,Engine,BackupRetentionPeriod,PreferredBackupWindow,MultiAZ,DeletionProtection,DBSubnetGroup.DBSubnetGroupName,AllocatedStorage]" \
  --output text 2>/dev/null || true)
if [ -z "$DB_FACTS" ]; then
  echo "    ✗ Could not describe '${DB_INSTANCE_ID}'. Either it does not exist in"
  echo "      ${AWS_REGION}, or these credentials lack rds:DescribeDBInstances."
  echo "      Check with: aws rds describe-db-instances --db-instance-identifier ${DB_INSTANCE_ID} --region ${AWS_REGION}"
  exit 1
fi
read -r DB_ARN DB_CLASS DB_ENGINE DB_RETENTION DB_WINDOW DB_MULTIAZ DB_DELPROT DB_SUBNET_GROUP DB_STORAGE <<< "$DB_FACTS"
DB_SG_IDS=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" --region "$AWS_REGION" \
  --query "DBInstances[0].VpcSecurityGroups[?Status=='active'].VpcSecurityGroupId" --output text 2>/dev/null | tr '\t' ' ' || true)
DRILL_INSTANCE_CLASS="${DRILL_INSTANCE_CLASS:-$DB_CLASS}"

note "instance   ${DB_INSTANCE_ID} (${DB_ENGINE}, ${DB_CLASS}, ${DB_STORAGE} GB, multi-az=${DB_MULTIAZ})"
note "retention  ${DB_RETENTION} day(s) currently, window ${DB_WINDOW}"
note "deletion protection: ${DB_DELPROT}"
if [ "$DB_RETENTION" = "0" ]; then
  note "⚠ RETENTION IS ZERO — there are no automated backups and no PITR at all."
fi

if $DRILL; then
  # ======================================================================
  #                            RESTORE DRILL
  # ======================================================================
  step "RESTORE DRILL — ${DB_INSTANCE_ID} -> ${DB_INSTANCE_ID}-${DRILL_SUFFIX}"

  if [ "$DB_RETENTION" = "0" ]; then
    echo "    ✗ Backup retention is 0 — there is nothing to restore from."
    echo "      Run './deploy/aws/setup-backups.sh --apply' first."
    exit 1
  fi

  # ---- RPO ------------------------------------------------------------
  # RPO is the data you lose, measured as the gap between now and the newest
  # point you could restore to. RDS ships transaction logs to S3 roughly every
  # 5 minutes, so LatestRestorableTime trails real time by about that much.
  # Reading it BEFORE the restore is what makes this a measurement rather than
  # a quote from the documentation.
  LATEST=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" \
    --region "$AWS_REGION" --query "DBInstances[0].LatestRestorableTime" --output text)
  EARLIEST=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" \
    --region "$AWS_REGION" --query "DBInstances[0].EarliestRestorableTime" --output text)
  T0_EPOCH=$(date -u +%s)
  # Deliberately NOT defaulted to "now" on a parse failure: that would print a
  # reassuring RPO of 0 seconds for a measurement that never happened, which is
  # the same false-confidence failure the PlanetScale cron had.
  if ! LATEST_EPOCH=$(date -u -d "$LATEST" +%s 2>/dev/null); then
    echo "    ✗ Could not parse LatestRestorableTime ('${LATEST}') — cannot measure RPO."
    echo "      If this is 'None', PITR is not active yet; wait for the first"
    echo "      backup to complete and re-run the drill."
    exit 1
  fi
  RPO_SECONDS=$(( T0_EPOCH - LATEST_EPOCH ))

  note "earliest restorable: ${EARLIEST}"
  note "latest restorable:   ${LATEST}"
  note "MEASURED RPO:        ${RPO_SECONDS}s ($(( RPO_SECONDS / 60 )) min) of writes would be lost right now"

  TARGET_ID="${DB_INSTANCE_ID}-${DRILL_SUFFIX}"

  # ---- restore --------------------------------------------------------
  # Same subnet group and security groups as production so the scratch
  # instance is reachable from the EC2 box for verification, and so the drill
  # exercises the real network path rather than a convenient one.
  # --no-multi-az and --no-deletion-protection: this is a throwaway, and
  # deletion protection on a scratch instance turns teardown into a two-step
  # dance that people forget, leaving a full-size instance billing forever.
  # A drill that is interrupted (Ctrl-C, SSH drop, a failed describe partway
  # through the wait loop) would otherwise leave a production-sized instance
  # running indefinitely with nothing pointing at it. The trap cannot safely
  # delete it unattended — the operator may be mid-investigation — so it does
  # the next best thing and makes the leak impossible to miss.
  if $APPLY; then
    trap 'echo; echo "⚠ Drill interrupted. Scratch instance ${TARGET_ID} may still exist and bill."; echo "  Check:  aws rds describe-db-instances --db-instance-identifier ${TARGET_ID} --region ${AWS_REGION}"; echo "  Delete: aws rds delete-db-instance --db-instance-identifier ${TARGET_ID} --skip-final-snapshot --delete-automated-backups --region ${AWS_REGION}"' EXIT INT TERM
  fi

  note "starting restore to the latest restorable time..."
  # shellcheck disable=SC2086  # DB_SG_IDS is an intentional word-split list
  run aws rds restore-db-instance-to-point-in-time \
    --source-db-instance-identifier "$DB_INSTANCE_ID" \
    --target-db-instance-identifier "$TARGET_ID" \
    --use-latest-restorable-time \
    --db-instance-class "$DRILL_INSTANCE_CLASS" \
    --db-subnet-group-name "$DB_SUBNET_GROUP" \
    --vpc-security-group-ids $DB_SG_IDS \
    --no-multi-az --no-publicly-accessible --no-deletion-protection \
    --tags "Key=Purpose,Value=restore-drill" "Key=Ephemeral,Value=true" \
    --region "$AWS_REGION" --no-cli-pager

  if ! $APPLY; then
    echo
    note "[dry-run] would then poll for availability, measure RTO, verify, and delete."
    note "Re-run with '--drill --apply' to perform and measure a real restore."
    exit 0
  fi

  # ---- RTO ------------------------------------------------------------
  # Polled rather than `aws rds wait db-instance-available`, because that
  # waiter gives up after 30 attempts (~15 min) and a restore of any real size
  # takes longer — a waiter timeout would look like a failed drill.
  note "waiting for ${TARGET_ID} to become available (typically 10-25 min)..."
  while true; do
    STATUS=$(aws rds describe-db-instances --db-instance-identifier "$TARGET_ID" \
      --region "$AWS_REGION" --query "DBInstances[0].DBInstanceStatus" --output text 2>/dev/null || echo "unknown")
    [ "$STATUS" = "available" ] && break
    case "$STATUS" in
      failed|incompatible-*|deleting)
        echo "    ✗ restore ended in state '${STATUS}'. Check the RDS events:"
        echo "      aws rds describe-events --source-identifier ${TARGET_ID} \\"
        echo "        --source-type db-instance --duration 60 --region ${AWS_REGION}"
        exit 1 ;;
    esac
    printf '\r    status: %-28s %4ds elapsed' "$STATUS" "$(( $(date -u +%s) - T0_EPOCH ))"
    sleep 20
  done
  echo
  T1_EPOCH=$(date -u +%s)
  RTO_SECONDS=$(( T1_EPOCH - T0_EPOCH ))
  note "MEASURED RTO: ${RTO_SECONDS}s ($(( RTO_SECONDS / 60 )) min) from 'go' to an available instance"
  note "  (this is restore time only — add the time to repoint the app: edit"
  note "   DATABASE_URL/PLANETSCALE_DATABASE_URL in /home/${EC2_USER}/.env, restart"
  note "   the ps-http-sim container and ${CONTAINER_NAME:-affiliate-app}, ~2-3 min)"

  DRILL_ENDPOINT=$(aws rds describe-db-instances --db-instance-identifier "$TARGET_ID" \
    --region "$AWS_REGION" --query "DBInstances[0].Endpoint.Address" --output text)
  note "endpoint: ${DRILL_ENDPOINT}"

  # ---- verify ---------------------------------------------------------
  # A restore that completes is not a restore that worked. These queries
  # answer the two questions that matter: is the schema and row count intact
  # (not a half-replayed log), and how fresh is the newest row (the RPO
  # measured above, confirmed from the data itself rather than from an API
  # field).
  step "Verifying the restored data"
  VERIFY_SQL="SELECT 'Link' t, COUNT(*) rows_, MAX(createdAt) newest FROM Link
UNION ALL SELECT 'Project', COUNT(*), MAX(createdAt) FROM Project
UNION ALL SELECT 'Partner', COUNT(*), MAX(createdAt) FROM Partner
UNION ALL SELECT 'Commission', COUNT(*), MAX(createdAt) FROM Commission;"

  # Credentials come from the live .env on the EC2 box — the restored instance
  # keeps the source's master user and password — with only the host swapped.
  # mysql runs in a throwaway container so the drill does not depend on a
  # client being installed on the instance.
  #
  # The heredoc is QUOTED ('REMOTE') and the host, env path and SQL are passed
  # as positional arguments to `bash -s --`. Interpolating them into an
  # unquoted heredoc instead means escaping every $ and \ in the body, and one
  # missed backslash produces a script that still runs and quietly queries the
  # wrong thing — the worst possible failure in a verification step.
  REMOTE_VERIFY=$(cat <<'REMOTE'
set -euo pipefail
DBHOST="$1"; ENV_FILE="$2"; SQL="$3"

# Percent-decode: DATABASE_URL is a URL, so a password containing '!' or '@'
# is stored encoded (%21, %40). Passing the raw encoded string to mysql
# authenticates with the wrong password and the drill fails for a reason that
# looks exactly like a broken restore.
urldecode() { printf '%b' "${1//%/\\x}"; }

URL=$(grep -E '^DATABASE_URL=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"')
if [ -z "$URL" ]; then
  echo "no DATABASE_URL in $ENV_FILE" >&2
  exit 1
fi
CREDS=$(printf '%s' "$URL" | sed -E 's#^mysql://([^@]+)@.*#\1#')
DBUSER=$(urldecode "${CREDS%%:*}")
DBPASS=$(urldecode "${CREDS#*:}")
DBNAME=$(printf '%s' "$URL" | sed -E 's#^.*/([^/?]+)(\?.*)?$#\1#')

docker run --rm mysql:8.0 mysql \
  -h "$DBHOST" -u "$DBUSER" -p"$DBPASS" "$DBNAME" \
  --connect-timeout=15 -e "$SQL"
REMOTE
)

  PROD_ENDPOINT=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" \
    --region "$AWS_REGION" --query "DBInstances[0].Endpoint.Address" --output text)

  # ssh does NOT quote the arguments it is given — it joins them with spaces
  # and hands the result to the remote login shell. The SQL contains spaces,
  # commas, parens and quotes, so it must be pre-quoted for THAT shell or it
  # arrives as a dozen mangled words. printf %q produces exactly that quoting.
  verify_against() {
    local host="$1" label="$2" remote_args
    remote_args=$(printf '%q %q %q' "$host" "/home/${EC2_USER}/.env" "$VERIFY_SQL")
    echo
    echo "    --- ${label} (${host}) ---"
    ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new "${EC2_USER}@${EC2_HOST}" \
      "bash -s -- ${remote_args}" <<< "$REMOTE_VERIFY" \
      || note "⚠ ${label} verification query failed — see the error above"
  }

  if [ -f "$SSH_KEY" ]; then
    note "running verification queries via ${EC2_USER}@${EC2_HOST}"
    verify_against "$DRILL_ENDPOINT" "RESTORED ${TARGET_ID}"
    verify_against "$PROD_ENDPOINT" "PRODUCTION ${DB_INSTANCE_ID}"
    echo
    note "Compare the two tables. Row counts on the restore should be equal to or"
    note "very slightly below production (by the writes inside the RPO window),"
    note "and 'newest' on the restore should be within ~${RPO_SECONDS}s of production."
  else
    note "No SSH key at ${SSH_KEY} — run this by hand ON the EC2 box."
    note "Save the script below as /tmp/verify.sh, then run it twice:"
    note "  bash /tmp/verify.sh ${DRILL_ENDPOINT} /home/${EC2_USER}/.env \"\$SQL\"   # restored"
    note "  bash /tmp/verify.sh ${PROD_ENDPOINT} /home/${EC2_USER}/.env \"\$SQL\"    # production"
    note "...with SQL set to:"
    echo
    echo "$VERIFY_SQL" | sed 's/^/      /'
    echo
    echo "$REMOTE_VERIFY" | sed 's/^/      /'
  fi

  # ---- teardown -------------------------------------------------------
  step "Tearing down the scratch instance"
  # --skip-final-snapshot: a final snapshot of a drill restore is a copy of a
  # copy, and it bills until someone notices it. Deleting unconditionally (not
  # behind a prompt) is deliberate: a drill that leaves a full-size instance
  # running is a drill people stop doing.
  #
  # Failure here is NOT fatal: the operator has just waited half an hour for
  # the RTO/RPO numbers below, and aborting before printing them because a
  # delete call flaked would throw away the entire point of the exercise.
  note "deleting ${TARGET_ID}"
  TEARDOWN_OK=true
  aws rds delete-db-instance --db-instance-identifier "$TARGET_ID" \
    --skip-final-snapshot --delete-automated-backups \
    --region "$AWS_REGION" --no-cli-pager >/dev/null 2>&1 || TEARDOWN_OK=false
  # The trap armed before the restore is no longer needed either way: if the
  # delete failed, the explicit warning below is louder than the trap's.
  trap - EXIT INT TERM

  echo
  echo "✅ DRILL COMPLETE — record these in the DP-12 ticket:"
  echo "     restored from:  ${DB_INSTANCE_ID} @ ${LATEST}"
  echo "     MEASURED RPO:   ${RPO_SECONDS}s  ($(( RPO_SECONDS / 60 )) min)"
  echo "     MEASURED RTO:   ${RTO_SECONDS}s  ($(( RTO_SECONDS / 60 )) min), + ~3 min to repoint the app"
  echo "     instance class: ${DRILL_INSTANCE_CLASS} (production is ${DB_CLASS})"
  if $TEARDOWN_OK; then
    echo "     scratch instance ${TARGET_ID} is being deleted."
  else
    echo
    echo "   ⚠⚠ TEARDOWN FAILED — ${TARGET_ID} IS STILL RUNNING AND BILLING."
    echo "      Delete it by hand, now:"
    echo "        aws rds delete-db-instance --db-instance-identifier ${TARGET_ID} \\"
    echo "          --skip-final-snapshot --delete-automated-backups --region ${AWS_REGION}"
    echo "      (if it refuses, it may still be in 'creating'/'modifying' — retry shortly)"
  fi
  echo
  echo "   Re-run this drill quarterly, and after any change to the instance"
  echo "   class, storage size, or engine version — RTO scales with all three."
  exit 0
fi

# ======================================================================
#                          CONFIGURATION MODE
# ======================================================================

# ---- 1. automated backups + PITR --------------------------------------
step "[1/4] Automated backups and point-in-time recovery"
# Setting BackupRetentionPeriod > 0 is what enables PITR; there is no separate
# switch. RDS then ships transaction logs to S3 continuously, and any second
# inside the window becomes restorable.
#
# --apply-immediately: going from 0 to non-zero retention causes a brief
# outage (RDS takes the first snapshot and restarts backup machinery).
# Non-zero to non-zero does not. If retention is currently 0, run this during
# the backup window rather than mid-afternoon.
if [ "$DB_RETENTION" = "0" ]; then
  note "⚠ retention is 0 -> ${BACKUP_RETENTION_DAYS}: this causes a SHORT OUTAGE."
  note "  Prefer running this inside ${BACKUP_WINDOW} UTC."
fi
note "retention ${DB_RETENTION} -> ${BACKUP_RETENTION_DAYS} days, window ${BACKUP_WINDOW} UTC"
run aws rds modify-db-instance --db-instance-identifier "$DB_INSTANCE_ID" \
  --backup-retention-period "$BACKUP_RETENTION_DAYS" \
  --preferred-backup-window "$BACKUP_WINDOW" \
  --preferred-maintenance-window "$MAINTENANCE_WINDOW" \
  --copy-tags-to-snapshot \
  --deletion-protection \
  --apply-immediately \
  --region "$AWS_REGION" --no-cli-pager
note "--copy-tags-to-snapshot: without it snapshots carry no tags, so they are"
note "  invisible to cost allocation and to any tag-based retention policy you"
note "  add later — and an untagged snapshot is the first thing someone deletes"
note "  during a cleanup because nothing says what it belongs to."
note "--deletion-protection: the single highest-value flag here. It is the only"
note "  thing standing between a mistyped delete-db-instance and total loss."

# ---- 2. verify PITR is real -------------------------------------------
step "[2/4] Verifying the recovery window"
if $APPLY; then
  # The modify above is asynchronous; the restorable window only appears once
  # the first backup has been taken. Reporting it here rather than assuming it
  # is the difference between "configured" and "working".
  LATEST=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" \
    --region "$AWS_REGION" --query "DBInstances[0].LatestRestorableTime" --output text 2>/dev/null || echo "None")
  EARLIEST=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE_ID" \
    --region "$AWS_REGION" --query "DBInstances[0].EarliestRestorableTime" --output text 2>/dev/null || echo "None")
  if [ "$LATEST" = "None" ] || [ -z "$LATEST" ]; then
    note "⚠ no restorable window yet — the first backup has not completed."
    note "  Re-check in ~30 minutes:"
    note "    aws rds describe-db-instances --db-instance-identifier ${DB_INSTANCE_ID} \\"
    note "      --region ${AWS_REGION} --query 'DBInstances[0].[EarliestRestorableTime,LatestRestorableTime]'"
  else
    note "restorable from ${EARLIEST} to ${LATEST}"
    note "✓ PITR is live. Anything inside that range can be restored to the second."
  fi
else
  echo "    [dry-run] would read EarliestRestorableTime / LatestRestorableTime"
fi

# ---- 3. long-term retention via AWS Backup ----------------------------
step "[3/4] AWS Backup plan for long-term snapshots"
# Why a second mechanism at all: RDS automated backups are capped at 35 days
# AND are deleted with the instance. If someone deletes the instance (or the
# account is compromised), the automated backups go with it. AWS Backup keeps
# recovery points in a separate vault with its own access policy, and can hold
# them for a year at snapshot prices rather than PITR prices.
note "vault ${BACKUP_VAULT}"
if aws backup describe-backup-vault --backup-vault-name "$BACKUP_VAULT" --region "$AWS_REGION" >/dev/null 2>&1; then
  note "vault already exists"
else
  run aws backup create-backup-vault --backup-vault-name "$BACKUP_VAULT" \
    --region "$AWS_REGION" --no-cli-pager
fi

BACKUP_ROLE_ARN="arn:aws:iam::$(aws sts get-caller-identity --query Account --output text 2>/dev/null || echo DRYRUN):role/service-role/${BACKUP_ROLE_NAME}"
if aws iam get-role --role-name "$BACKUP_ROLE_NAME" >/dev/null 2>&1; then
  BACKUP_ROLE_ARN=$(aws iam get-role --role-name "$BACKUP_ROLE_NAME" --query "Role.Arn" --output text)
  note "reusing service role ${BACKUP_ROLE_ARN}"
else
  note "creating service role ${BACKUP_ROLE_NAME}"
  run aws iam create-role --role-name "$BACKUP_ROLE_NAME" --path /service-role/ \
    --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"backup.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
  run aws iam attach-role-policy --role-name "$BACKUP_ROLE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup
  run aws iam attach-role-policy --role-name "$BACKUP_ROLE_NAME" \
    --policy-arn arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForRestores
  $APPLY && sleep 10
fi

# Two rules, chosen to cover different questions:
#   daily-35   "what did this look like last month" — overlaps and outlives the
#              14-day PITR window, and survives deletion of the instance.
#   monthly-365 "what did this look like in March" — audit, disputes, and
#              slow-burn corruption nobody caught for a quarter.
# Both start at 21:30 UTC, after the RDS backup window, so the two snapshot
# jobs never contend for the same I/O.
PLAN_JSON="{
  \"BackupPlanName\": \"${BACKUP_PLAN_NAME}\",
  \"Rules\": [
    {\"RuleName\": \"daily-35\",
     \"TargetBackupVaultName\": \"${BACKUP_VAULT}\",
     \"ScheduleExpression\": \"cron(30 21 * * ? *)\",
     \"StartWindowMinutes\": 60, \"CompletionWindowMinutes\": 180,
     \"Lifecycle\": {\"DeleteAfterDays\": 35}},
    {\"RuleName\": \"monthly-365\",
     \"TargetBackupVaultName\": \"${BACKUP_VAULT}\",
     \"ScheduleExpression\": \"cron(30 21 1 * ? *)\",
     \"StartWindowMinutes\": 60, \"CompletionWindowMinutes\": 360,
     \"Lifecycle\": {\"DeleteAfterDays\": 365}}
  ]
}"

PLAN_ID=$(aws backup list-backup-plans --region "$AWS_REGION" \
  --query "BackupPlansList[?BackupPlanName=='${BACKUP_PLAN_NAME}'].BackupPlanId | [0]" --output text 2>/dev/null || echo None)
if [ -n "$PLAN_ID" ] && [ "$PLAN_ID" != "None" ]; then
  note "updating plan ${PLAN_ID}"
  run aws backup update-backup-plan --backup-plan-id "$PLAN_ID" \
    --backup-plan "$PLAN_JSON" --region "$AWS_REGION" --no-cli-pager
else
  note "creating plan ${BACKUP_PLAN_NAME}"
  if $APPLY; then
    PLAN_ID=$(aws backup create-backup-plan --backup-plan "$PLAN_JSON" \
      --region "$AWS_REGION" --query BackupPlanId --output text)
    note "created ${PLAN_ID}"
  else
    echo "    [dry-run] aws backup create-backup-plan --backup-plan '<daily-35 + monthly-365>'"
    PLAN_ID="DRYRUN"
  fi
fi

# Selected by explicit ARN, not by tag: tag-based selection fails open — a
# resource that loses its tag silently stops being backed up and nothing
# reports it. An ARN either matches or the selection errors.
SELECTION_EXISTS=$(aws backup list-backup-selections --backup-plan-id "$PLAN_ID" --region "$AWS_REGION" \
  --query "BackupSelectionsList[?SelectionName=='${DB_INSTANCE_ID}'].SelectionId | [0]" --output text 2>/dev/null || echo None)
if [ -n "$SELECTION_EXISTS" ] && [ "$SELECTION_EXISTS" != "None" ]; then
  note "selection for ${DB_INSTANCE_ID} already present"
else
  note "selecting ${DB_INSTANCE_ID} into the plan"
  run aws backup create-backup-selection --backup-plan-id "$PLAN_ID" \
    --backup-selection "{\"SelectionName\":\"${DB_INSTANCE_ID}\",\"IamRoleArn\":\"${BACKUP_ROLE_ARN}\",\"Resources\":[\"${DB_ARN}\"]}" \
    --region "$AWS_REGION" --no-cli-pager
fi

# ---- 4. alarm on backup failure ---------------------------------------
step "[4/4] Alarm on failed backup jobs"
# Backups that silently stop failing-open is the exact trap the PlanetScale
# cron set. A backup system with no alarm on it is a belief, not a control.
TOPIC_ARN=$(aws sns list-topics --region "$AWS_REGION" \
  --query "Topics[?ends_with(TopicArn, \`:${SNS_TOPIC_NAME}\`)].TopicArn | [0]" --output text 2>/dev/null || echo None)
if [ -z "$TOPIC_ARN" ] || [ "$TOPIC_ARN" = "None" ]; then
  if $APPLY; then
    note "⚠ SNS topic '${SNS_TOPIC_NAME}' not found — skipping the alarm."
    note "  Run ./deploy/aws/setup-monitoring.sh --apply (it owns the topic),"
    note "  then re-run this script to attach the alarm."
  else
    note "topic not found (expected in a dry run before setup-monitoring.sh)"
  fi
  TOPIC_ARN=""
fi

if [ -n "$TOPIC_ARN" ]; then
  # Threshold >= 1 over 24 hours, not over 5 minutes: there is one backup job a
  # day, so a shorter window would mostly evaluate on no data. One failure is
  # worth knowing about immediately — unlike a 5xx, there is no "acceptable
  # rate" of failed backups.
  note "${ALARM_PREFIX}-backup-job-failed  (>= 1 failure / 24h)"
  run aws cloudwatch put-metric-alarm --region "$AWS_REGION" \
    --alarm-name "${ALARM_PREFIX}-backup-job-failed" \
    --alarm-description "An AWS Backup job for ${DB_INSTANCE_ID} failed. Check: aws backup list-backup-jobs --by-backup-vault-name ${BACKUP_VAULT} --by-state FAILED --region ${AWS_REGION}" \
    --namespace AWS/Backup --metric-name NumberOfBackupJobsFailed \
    --dimensions "Name=BackupVaultName,Value=${BACKUP_VAULT}" \
    --statistic Sum --period 86400 \
    --comparison-operator GreaterThanOrEqualToThreshold --threshold 1 \
    --evaluation-periods 1 --datapoints-to-alarm 1 \
    --treat-missing-data notBreaching \
    --alarm-actions "$TOPIC_ARN" --ok-actions "$TOPIC_ARN" \
    --tags "Key=Component,Value=backups"
fi

echo
if $APPLY; then
  cat <<SUMMARY
✅ Backups configured.

   PITR window        last ${BACKUP_RETENTION_DAYS} days, restorable to the second
   daily snapshots    kept 35 days in ${BACKUP_VAULT}
   monthly snapshots  kept 365 days in ${BACKUP_VAULT}
   deletion protection enabled on ${DB_INSTANCE_ID}

   NONE OF THIS IS PROVEN YET. DP-12 asks for a measured restore. Run:

     ./deploy/aws/setup-backups.sh --drill --apply

   It restores to the latest restorable point in a scratch instance of the
   same class, times it, runs row-count and freshness queries against both the
   restore and production, prints the measured RTO/RPO, and deletes the
   scratch instance. Budget 30-45 minutes and roughly one instance-hour of
   cost. Put the numbers it prints in the ticket; re-run it quarterly.
SUMMARY
else
  echo "Dry run complete. Re-run with --apply to make these changes,"
  echo "then with '--drill --apply' to perform and measure a real restore."
fi
