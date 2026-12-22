#!/usr/bin/env bash
# Stand up STAGING: its own EC2 + RDS + ALB + ECR repo + CodeBuild project +
# DNS, isolated from production (DP-10.1). Dry run by default.
#
# Isolation is the acceptance criterion, so nothing here is shared with prod:
#   - own VPC security groups (staging SGs only reference each other)
#   - own RDS instance, own generated master password (RDS-managed secret,
#     never printed, never in this repo)
#   - own ALB + target group + ECR repo + CodeBuild project
#   - own hostnames: stg-partners / stg-portal / stg-admin .${ROOT_DOMAIN}
#
# What stays manual (printed at the end): the staging .env on the box, the
# ps-http-sim sidecar, `pnpm prisma:push` against the staging DB, and filling
# EC2_HOST in deploy/env/staging.env. Seed data is DP-10.6.
#
# Required env (no defaults, because they are account specific):
#   VPC_ID  SUBNET_IDS="subnet-a subnet-b" (>=2 AZs, public for ALB+EC2)
#   KEY_NAME (existing EC2 key pair)  CERT_ARN (ACM cert covering the 3 hosts)
# Optional: ROOT_DOMAIN INSTANCE_TYPE DB_CLASS DB_STORAGE_GB OFFICE_CIDR
#
# Usage:
#   VPC_ID=... SUBNET_IDS="..." KEY_NAME=... CERT_ARN=... ./deploy/aws/setup-staging.sh
#   ... ./deploy/aws/setup-staging.sh --apply
#
# Needs: ec2:*, rds:CreateDBInstance/CreateDBSubnetGroup, elasticloadbalancing:*,
#        ecr:CreateRepository, codebuild:BatchGetProjects/CreateProject,
#        route53:ChangeResourceRecordSets, ssm:GetParameter
set -euo pipefail

AWS_REGION="${AWS_REGION:-ap-south-1}"
ROOT_DOMAIN="${ROOT_DOMAIN:-spacemarvel.com}"
P="${P:-affiliate-staging}"
INSTANCE_TYPE="${INSTANCE_TYPE:-t3.medium}"
DB_CLASS="${DB_CLASS:-db.t3.small}"
DB_STORAGE_GB="${DB_STORAGE_GB:-20}"
OFFICE_CIDR="${OFFICE_CIDR:-}"          # optional ssh source; else SSM only
PROD_CODEBUILD="${PROD_CODEBUILD:-affiliate-build}"
HOSTS=("stg-partners" "stg-portal" "stg-admin")
: "${VPC_ID:?set VPC_ID}" "${SUBNET_IDS:?set SUBNET_IDS}" "${KEY_NAME:?set KEY_NAME}" "${CERT_ARN:?set CERT_ARN}"
read -r -a SUBNETS <<< "$SUBNET_IDS"
[ "${#SUBNETS[@]}" -ge 2 ] || { echo "SUBNET_IDS needs >= 2 subnets (ALB requirement)"; exit 1; }

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
APPLY=false; [ "${1:-}" = "--apply" ] && APPLY=true
step() { echo; echo "==> $1"; }
note() { echo "    $1"; }
run() { if $APPLY; then "$@"; else echo "    [dry-run] $*"; fi; }
# out VAR <cmd...>: capture in --apply, else a placeholder.
out() { local v="$1"; shift; if $APPLY; then printf -v "$v" '%s' "$("$@")"; else printf -v "$v" '<%s>' "$v"; echo "    [dry-run] $*"; fi; }
$APPLY || { echo; echo "DRY RUN — nothing will be changed. Re-run with --apply."; }

step "[1/7] Security groups"
out ALB_SG aws ec2 create-security-group --group-name "$P-alb" --description "staging ALB" --vpc-id "$VPC_ID" --region "$AWS_REGION" --query GroupId --output text
out EC2_SG aws ec2 create-security-group --group-name "$P-ec2" --description "staging app" --vpc-id "$VPC_ID" --region "$AWS_REGION" --query GroupId --output text
out DB_SG  aws ec2 create-security-group --group-name "$P-db"  --description "staging db"  --vpc-id "$VPC_ID" --region "$AWS_REGION" --query GroupId --output text
run aws ec2 authorize-security-group-ingress --group-id "$ALB_SG" --protocol tcp --port 443 --cidr 0.0.0.0/0 --region "$AWS_REGION"
run aws ec2 authorize-security-group-ingress --group-id "$ALB_SG" --protocol tcp --port 80  --cidr 0.0.0.0/0 --region "$AWS_REGION"
run aws ec2 authorize-security-group-ingress --group-id "$EC2_SG" --protocol tcp --port 3000 --source-group "$ALB_SG" --region "$AWS_REGION"
[ -n "$OFFICE_CIDR" ] && run aws ec2 authorize-security-group-ingress --group-id "$EC2_SG" --protocol tcp --port 22 --cidr "$OFFICE_CIDR" --region "$AWS_REGION"
# DB reachable ONLY from the staging app SG: this is the isolation from prod data.
run aws ec2 authorize-security-group-ingress --group-id "$DB_SG" --protocol tcp --port 3306 --source-group "$EC2_SG" --region "$AWS_REGION"

step "[2/7] RDS MySQL (staging, not public, managed master password)"
run aws rds create-db-subnet-group --db-subnet-group-name "$P" --db-subnet-group-description "staging" \
  --subnet-ids "${SUBNETS[@]}" --region "$AWS_REGION"
run aws rds create-db-instance --db-instance-identifier "$P" --engine mysql \
  --db-instance-class "$DB_CLASS" --allocated-storage "$DB_STORAGE_GB" --storage-encrypted \
  --master-username admin --manage-master-user-password \
  --db-subnet-group-name "$P" --vpc-security-group-ids "$DB_SG" --no-publicly-accessible \
  --backup-retention-period 3 --db-name dub --region "$AWS_REGION"
note "password: aws secretsmanager get-secret-value (secret ARN in describe-db-instances .MasterUserSecret)"

step "[3/7] EC2 (user-data.sh installs docker; ps-net network added here)"
out AMI aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 --region "$AWS_REGION" --query Parameter.Value --output text
UD="$(mktemp)"; trap 'rm -f "$UD"' EXIT
{ cat "$REPO_ROOT/deploy/user-data.sh"; echo 'sleep 5; docker network create ps-net || true'; } > "$UD"
out INSTANCE_ID aws ec2 run-instances --image-id "$AMI" --instance-type "$INSTANCE_TYPE" --key-name "$KEY_NAME" \
  --subnet-id "${SUBNETS[0]}" --security-group-ids "$EC2_SG" --associate-public-ip-address \
  --iam-instance-profile Name="${EC2_INSTANCE_PROFILE:-affiliate-ec2-role}" --user-data "file://$UD" \
  --block-device-mappings 'DeviceName=/dev/xvda,Ebs={VolumeSize=30,VolumeType=gp3}' \
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=$P}]" --region "$AWS_REGION" --query 'Instances[0].InstanceId' --output text
note "instance profile must allow ecr:GetAuthorizationToken + ecr pull on affiliate-staging"

step "[4/7] ALB + target group + listeners"
out ALB_ARN aws elbv2 create-load-balancer --name "$P" --subnets "${SUBNETS[@]}" --security-groups "$ALB_SG" --region "$AWS_REGION" --query 'LoadBalancers[0].LoadBalancerArn' --output text
out TG_ARN aws elbv2 create-target-group --name "$P" --protocol HTTP --port 3000 --vpc-id "$VPC_ID" \
  --health-check-path /api/health --region "$AWS_REGION" --query 'TargetGroups[0].TargetGroupArn' --output text
run aws elbv2 register-targets --target-group-arn "$TG_ARN" --targets "Id=$INSTANCE_ID" --region "$AWS_REGION"
run aws elbv2 create-listener --load-balancer-arn "$ALB_ARN" --protocol HTTPS --port 443 --certificates "CertificateArn=$CERT_ARN" \
  --default-actions "Type=forward,TargetGroupArn=$TG_ARN" --region "$AWS_REGION"
run aws elbv2 create-listener --load-balancer-arn "$ALB_ARN" --protocol HTTP --port 80 \
  --default-actions 'Type=redirect,RedirectConfig={Protocol=HTTPS,Port=443,StatusCode=HTTP_301}' --region "$AWS_REGION"

step "[5/7] DNS: ${HOSTS[*]/%/.$ROOT_DOMAIN}"
ZONE_ID=$(aws route53 list-hosted-zones-by-name --dns-name "${ROOT_DOMAIN}." --query 'HostedZones[0].Id' --output text 2>/dev/null || echo "<ZONE_ID>")
out ALB_DNS aws elbv2 describe-load-balancers --load-balancer-arns "$ALB_ARN" --region "$AWS_REGION" --query 'LoadBalancers[0].[DNSName,CanonicalHostedZoneId]' --output text
read -r ALB_HOST ALB_ZONE <<< "$ALB_DNS"; ALB_ZONE="${ALB_ZONE:-<alb-zone>}"
for h in "${HOSTS[@]}"; do
  run aws route53 change-resource-record-sets --hosted-zone-id "$ZONE_ID" --change-batch \
    "{\"Changes\":[{\"Action\":\"UPSERT\",\"ResourceRecordSet\":{\"Name\":\"$h.$ROOT_DOMAIN\",\"Type\":\"A\",\"AliasTarget\":{\"HostedZoneId\":\"$ALB_ZONE\",\"DNSName\":\"$ALB_HOST\",\"EvaluateTargetHealth\":true}}}]}"
done

step "[6/7] ECR repo (deploy/env/staging.env ECR_REPO)"
run aws ecr create-repository --repository-name affiliate-staging --region "$AWS_REGION"

step "[7/7] CodeBuild project cloned from ${PROD_CODEBUILD} with staging overrides"
# buildspec.yml hardcodes prod ECR_REPO and NEXT_PUBLIC_* hosts; project-level
# env vars override them, so a staging image can never land in the prod repo.
if $APPLY; then
  aws codebuild batch-get-projects --names "$PROD_CODEBUILD" --region "$AWS_REGION" --query 'projects[0]' |
  jq --arg n "affiliate-build-staging" --arg d "$ROOT_DOMAIN" '
    {name:$n, source, artifacts, environment, serviceRole, timeoutInMinutes, logsConfig}
    | .environment.environmentVariables = [
        {name:"ECR_REPO",value:"affiliate-staging",type:"PLAINTEXT"},
        {name:"NEXT_PUBLIC_APP_DOMAIN",value:("https://stg-partners."+$d),type:"PLAINTEXT"},
        {name:"NEXT_PUBLIC_PARTNERS_DOMAIN",value:("https://stg-portal."+$d),type:"PLAINTEXT"},
        {name:"NEXT_PUBLIC_ADMIN_DOMAIN",value:("https://stg-admin."+$d),type:"PLAINTEXT"}]' > "$UD.cb"
  aws codebuild create-project --cli-input-json "file://$UD.cb" --region "$AWS_REGION" >/dev/null
  rm -f "$UD.cb"
else
  echo "    [dry-run] clone $PROD_CODEBUILD -> affiliate-build-staging (ECR_REPO + NEXT_PUBLIC_* overridden)"
fi

cat <<NEXT

Manual follow-ups (cannot be scripted safely):
  1. Set EC2_HOST=<instance public IP> in deploy/env/staging.env (instance: ${INSTANCE_ID}).
  2. Create ~/.env on the box from a STAGING template: staging DB URL, new AUTH/CRON secrets,
     NEXT_PUBLIC_* = stg-* hosts, Stripe TEST keys, a separate Tinybird workspace token.
     Never copy prod's .env.
  3. Start ps-http-sim on ps-net pointing at the staging RDS endpoint (same as prod).
  4. From a box in the VPC: DATABASE_URL=<staging> pnpm prisma:push, then DP-10.6 seed.
  5. ./deploy/deploy.sh --env staging, then curl https://stg-partners.${ROOT_DOMAIN}/api/health
  6. Isolation check: confirm DB_SG ${DB_SG} has no rule from prod SGs; staging .env has no prod hosts.
NEXT
