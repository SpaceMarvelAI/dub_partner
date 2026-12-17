#!/usr/bin/env bash
# Build, test, audit, and deploy dub_partner (apps/web) to EC2.
#
# Pipeline:
#   1. Dependency audit (warns, does not block)
#   2. Unit tests against your LOCAL dev DB (hard fail)
#   3. Package source + Docker build/push via CodeBuild, using AWS's
#      15GB build container instead of this machine (local next build
#      needs ~12GB heap and reliably OOMs on an 8GB dev machine)
#   4. SSH to the EC2 instance: pull the new image, run pending Prisma
#      migrations against the real DB, restart the container
#   5. Health check the running app
#
# Usage:
#   ./deploy/deploy.sh                        # build + deploy to production
#   ./deploy/deploy.sh --env staging          # build + deploy to staging
#   ./deploy/deploy.sh --env dev              # build + deploy to the dub-dev EC2
#   ./deploy/deploy.sh --rollback             # list deployable image tags
#   ./deploy/deploy.sh --rollback <tag>       # redeploy an existing image
#   ./deploy/deploy.sh --ref <git-ref>        # build a committed ref, not the tree
#   ./deploy/deploy.sh --skip-tests           # CI: the workflow already ran the suite
#
# --ref builds exactly what is committed at that ref (a branch, tag or sha),
# via `git archive`, instead of the working tree. Use it for anything that has
# to be reproducible — a release, a rollback-to-source, a CI build. See the
# note above the packaging step for why the working tree is still the default.
#
# Every build is pushed under a unique, immutable tag as well as :latest, and
# the container is started from that exact tag — never from :latest. That is
# what makes --rollback possible: :latest moves, a dated tag does not.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# ---- arguments ----
ENVIRONMENT="production"
ROLLBACK_TAG=""
ROLLBACK_MODE=false
SOURCE_REF=""
SKIP_TESTS=false
DEPLOY_METHOD_ARG=""
while [ $# -gt 0 ]; do
  case "$1" in
    --ref)
      SOURCE_REF="${2:-}"
      [ -z "$SOURCE_REF" ] && { echo "--ref needs a git ref (branch, tag or sha)"; exit 1; }
      shift 2
      ;;
    --skip-tests) SKIP_TESTS=true; shift ;;   # CI runs the suite itself (DP-10.4)
    --env)
      ENVIRONMENT="${2:-}"
      [ -z "$ENVIRONMENT" ] && { echo "--env needs a value (dev|staging|production)"; exit 1; }
      shift 2
      ;;
    --rollback)
      ROLLBACK_MODE=true
      # Optional tag; a bare --rollback lists what is available.
      if [ -n "${2:-}" ] && [ "${2#--}" = "${2:-}" ]; then ROLLBACK_TAG="$2"; shift 2; else shift; fi
      ;;
    --ssm) DEPLOY_METHOD_ARG="ssm"; shift ;;
    --ssh) DEPLOY_METHOD_ARG="ssh"; shift ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $1 (try --help)"; exit 1 ;;
  esac
done

# ---- config: one file per environment, see deploy/env/ ----
ENV_FILE="${REPO_ROOT}/deploy/env/${ENVIRONMENT}.env"
[ -f "$ENV_FILE" ] || { echo "No such environment: $ENVIRONMENT (expected $ENV_FILE)"; exit 1; }
# shellcheck disable=SC1090
source "$ENV_FILE"

# Guards against half-configured targets: staging ships with TODO placeholders
# so that running it before DP-10.1 provisions the instance fails here rather
# than halfway through a deploy.
case "$EC2_HOST" in
  TODO*|"") echo "✗ $ENVIRONMENT is not provisioned yet (EC2_HOST=$EC2_HOST in $ENV_FILE)"; exit 1 ;;
esac

# Overridable per invocation without editing the env file.
EC2_HOST="${DEPLOY_EC2_HOST:-$EC2_HOST}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/dub-partner-deploy-key.pem}"

# Deploy transport: ssh (default) or ssm (no inbound port or SSH key needed).
# Select with --ssm / --ssh or DEPLOY_METHOD in deploy/env/<environment>.env.
DEPLOY_METHOD="${DEPLOY_METHOD_ARG:-${DEPLOY_METHOD:-ssh}}"
case "$DEPLOY_METHOD" in
  ssh) ;;
  ssm)
    [ -n "${SSM_INSTANCE_ID:-}" ] || { echo "✗ DEPLOY_METHOD=ssm needs SSM_INSTANCE_ID in $ENV_FILE"; exit 1; }
    REGISTERED_ID=$(aws ssm describe-instance-information --region "$AWS_REGION" \
      --filters "Key=InstanceIds,Values=${SSM_INSTANCE_ID}" \
      --query "InstanceInformationList[0].InstanceId" --output text 2>/dev/null || true)
    if [ "$REGISTERED_ID" != "$SSM_INSTANCE_ID" ]; then
      echo "✗ ${SSM_INSTANCE_ID} is not registered with SSM in ${AWS_REGION}."
      echo "  Attach an instance profile with AmazonSSMManagedInstanceCore and make sure the SSM agent is running,"
      echo "  or deploy over SSH with --ssh."
      exit 1
    fi
    ;;
  *) echo "✗ Unknown DEPLOY_METHOD '$DEPLOY_METHOD' (ssh|ssm)"; exit 1 ;;
esac

IMAGE_URI="${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com/${ECR_REPO}"

# Immutable tag for this build.
#
# Without --ref the source packaged below is the WORKING TREE, not a commit, so
# the git sha alone would be a lie — the timestamp is what actually identifies
# the build, and -dirty records that the tree had uncommitted edits when it was
# built.
#
# With --ref the source IS exactly that commit, so the sha is the truth and
# never carries -dirty: the working tree is not consulted at all (DP-10.5).
if [ -n "$SOURCE_REF" ]; then
  if ! GIT_SHA="$(git -C "$REPO_ROOT" rev-parse --short --verify "${SOURCE_REF}^{commit}" 2>/dev/null)"; then
    echo "✗ --ref '${SOURCE_REF}' is not a commit in this repository"; exit 1
  fi
  echo "    source: committed ref ${SOURCE_REF} (${GIT_SHA}) — working tree ignored"
else
  GIT_SHA="$(git -C "$REPO_ROOT" rev-parse --short HEAD 2>/dev/null || echo nogit)"
  git -C "$REPO_ROOT" diff --quiet 2>/dev/null || GIT_SHA="${GIT_SHA}-dirty"
fi
IMAGE_TAG="$(date -u +%Y%m%d-%H%M%S)-${GIT_SHA}"

step() { echo; echo "==> $1"; }

# ---- rollback: skip audit/tests/build, deploy an image that already exists --
if $ROLLBACK_MODE; then
  if [ -z "$ROLLBACK_TAG" ]; then
    step "Deployable image tags in ${ECR_REPO} (most recent first)"
    aws ecr describe-images --repository-name "$ECR_REPO" --region "$AWS_REGION" \
      --query "sort_by(imageDetails,&imagePushedAt)[-15:].[imagePushedAt,imageTags[0]]" \
      --output text | sort -r
    echo
    echo "Redeploy one with: ./deploy/deploy.sh --env ${ENVIRONMENT} --rollback <tag>"
    exit 0
  fi
  if ! aws ecr describe-images --repository-name "$ECR_REPO" --region "$AWS_REGION" \
       --image-ids "imageTag=$ROLLBACK_TAG" >/dev/null 2>&1; then
    echo "✗ No image tagged '$ROLLBACK_TAG' in ${ECR_REPO}. List them with --rollback"
    exit 1
  fi
  IMAGE_TAG="$ROLLBACK_TAG"
  echo "Rolling ${ENVIRONMENT} back to ${IMAGE_TAG}"
fi

cd "$REPO_ROOT"

# Rollback redeploys an image that already exists in ECR, so stages 1-3
# (audit, tests, build) are skipped entirely: there is nothing new to build,
# and re-running tests against a tree that may have moved on would say nothing
# about the image being rolled back to.
if ! $ROLLBACK_MODE; then

# ---- 1. dependency audit (non-blocking) ----
step "[1/5] Dependency audit"
if ! pnpm audit --audit-level=high; then
  echo "    ⚠ pnpm audit found high/critical issues (see above). Continuing —"
  echo "      review these, but they don't block deploy on their own."
fi

# ---- 2. unit tests (hard fail) — needs your local docker-compose DB running ----
# Excludes tests that import tests/utils/integration* — those need a live
# deployed server + real API tokens (E2E_BASE_URL, E2E_TOKEN, ...) and can
# never pass in a local pre-deploy gate. Computed at run-time (not a static
# list) so it stays correct as the test suite evolves.
step "[2/5] Running test suite (apps/web)"
if $SKIP_TESTS; then echo "    skipped (--skip-tests)"; else
(
  cd apps/web
  pnpm prisma:generate
  # NOTE: vitest's --exclude only accumulates across repeats in the
  # --exclude="pattern" (equals-sign) form; --exclude "pattern" (space-
  # separated) silently drops all but one occurrence. Patterns also must be
  # relative to vitest.config.ts's `dir: "./tests"` (no "tests/" prefix) and
  # need a "**/" prefix, or they silently match nothing.
  EXCLUDE_ARGS=()
  while IFS= read -r f; do
    EXCLUDE_ARGS+=(--exclude="**/${f#tests/}")
  done < <(grep -rl "utils/integration" tests --include="*.test.ts")
  # webhooks test publishes via real QStash, whose callback URL is built from
  # APP_DOMAIN_WITH_NGROK — without a real ngrok tunnel this resolves to
  # localhost, which QStash's cloud service can't reach, so it fails
  # synchronously. Needs NEXT_PUBLIC_NGROK_URL set to run for real.
  EXCLUDE_ARGS+=(--exclude="**/webhooks/index.test.ts")
  echo "    (skipping ${#EXCLUDE_ARGS[@]} tests that need live external infra: E2E server+tokens, or an ngrok tunnel)"
  CI=true pnpm exec dotenv-flow -e .env -- vitest run -no-file-parallelism --bail=1 "${EXCLUDE_ARGS[@]}"
)
fi

# ---- 3. package source + build/push via CodeBuild ----
step "[3/5] Packaging source"
TMP_ZIP="$(mktemp -t dub-source-XXXX).zip"
# NOTE: this deliberately packages the current WORKING TREE, not `git archive
# HEAD` (committed-only). This repo has an external process that auto-commits
# at unpredictable times, so HEAD can lag behind what's actually on disk by
# the time this runs — a build from HEAD silently shipped stale code that way
# once already. `git ls-files --cached --others --exclude-standard` lists
# every tracked file (read at its current on-disk content, uncommitted edits
# included) plus untracked-but-not-gitignored files — .env is gitignored, so
# this is as safe against secret leaks as `git archive` was.
#
# DP-10.5: --ref overrides that and packages `git archive <ref>` instead, for
# builds that have to be reproducible. The auto-commit hazard above does not
# apply there, because the operator named the commit explicitly rather than
# relying on HEAD being current.
rm -f "$TMP_ZIP"
if [ -n "$SOURCE_REF" ]; then
  # `git archive` reads the committed tree only; nothing on disk is consulted,
  # so an uncommitted edit or a stray untracked file can never reach the build.
  git -C "$REPO_ROOT" archive --format=zip -o "$TMP_ZIP" "$GIT_SHA"
else
  git ls-files -z --cached --others --exclude-standard | xargs -0 zip -q "$TMP_ZIP"
fi
# deploy/Dockerfile, .dockerignore, buildspec.yml are tracked in the repo but
# CodeBuild's source.zip needs them at the ZIP ROOT, not under deploy/.
TMP_INJECT="$(mktemp -d)"
cp deploy/Dockerfile deploy/.dockerignore deploy/buildspec.yml "$TMP_INJECT/"
(cd "$TMP_INJECT" && zip -q "$TMP_ZIP" Dockerfile .dockerignore buildspec.yml)
rm -rf "$TMP_INJECT"

step "[3/5] Uploading source + starting CodeBuild"
aws s3 cp "$TMP_ZIP" "s3://${S3_SOURCE_BUCKET}/source.zip" --region "$AWS_REGION"
rm -f "$TMP_ZIP"
# IMAGE_TAG is computed here, not in buildspec.yml: CodeBuild's own
# $CODEBUILD_RESOLVED_SOURCE_VERSION is empty for an S3 source (no VCS commit
# to resolve), which is what produced an invalid trailing-colon tag before.
BUILD_ID=$(aws codebuild start-build --project-name "$CODEBUILD_PROJECT" --region "$AWS_REGION" \
  --environment-variables-override "name=IMAGE_TAG,value=${IMAGE_TAG},type=PLAINTEXT" \
  --query "build.id" --output text)
echo "    build: $BUILD_ID"

step "[3/5] Waiting for build (usually ~10 min)"
while true; do
  BUILD_STATUS=$(aws codebuild batch-get-builds --ids "$BUILD_ID" --region "$AWS_REGION" --query "builds[0].buildStatus" --output text)
  [ "$BUILD_STATUS" != "IN_PROGRESS" ] && break
  sleep 15
done
if [ "$BUILD_STATUS" != "SUCCEEDED" ]; then
  echo "    ✗ build $BUILD_STATUS — aborting deploy. Check CloudWatch logs:"
  echo "      /aws/codebuild/${CODEBUILD_PROJECT}  stream: ${BUILD_ID##*:}"
  exit 1
fi
echo "    ✓ build succeeded, image pushed as ${IMAGE_URI}:${IMAGE_TAG} (and :latest)"

fi  # end: stages skipped on rollback

# ---- 4. deploy to EC2 ----
# NOTE: this project has no prisma/migrations directory - schema changes are
# applied via `pnpm prisma:push`, a deliberate manual step reviewed by a
# human (it can be destructive), never auto-run here against production.
#
# The same remote script runs over SSH (as ec2-user) and over SSM
# (AWS-RunShellScript, as root), so keep it POSIX-shell safe.
REMOTE_SCRIPT=$(cat <<REMOTE
set -eu
[ -f /home/${EC2_USER}/.env ] || { echo "✗ /home/${EC2_USER}/.env is missing - provision it before deploying"; exit 1; }
aws ecr get-login-password --region ${AWS_REGION} | docker login --username AWS --password-stdin ${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com
docker pull ${IMAGE_URI}:${IMAGE_TAG}
# Dangling layers only (-f, not -af): prune -af deletes every image not
# currently in use, which wipes the previous release from the box and turns
# a 30-second rollback into a full ECR pull.
docker image prune -f

docker stop ${CONTAINER_NAME} 2>/dev/null || true
docker rm ${CONTAINER_NAME} 2>/dev/null || true
# --network ps-net: connects to the ps-http-proxy sidecar (ghcr.io/
# mattrobenolt/ps-http-sim, bridges PLANETSCALE_DATABASE_URL to the real
# RDS instance) - prismaEdge and lib/planetscale/* need this reachable
# or every edge/middleware DB call fails with ERR_SSL_WRONG_VERSION_NUMBER.
docker run -d --name ${CONTAINER_NAME} --restart unless-stopped \
  --network ps-net \
  --log-driver awslogs \
  --log-opt awslogs-region=${AWS_REGION} \
  --log-opt awslogs-group=/dub/${CONTAINER_NAME} \
  --log-opt awslogs-create-group=true \
  -p 3000:3000 --env-file /home/${EC2_USER}/.env ${IMAGE_URI}:${IMAGE_TAG}
REMOTE
)

if [ "$DEPLOY_METHOD" = "ssm" ]; then
  step "[4/5] Deploying ${IMAGE_TAG} via SSM to ${SSM_INSTANCE_ID} (${ENVIRONMENT})"
  INPUT_FILE="$(mktemp)"
  REMOTE_SCRIPT="$REMOTE_SCRIPT" SSM_INSTANCE_ID="$SSM_INSTANCE_ID" IMAGE_TAG="$IMAGE_TAG" python3 -c '
import json, os
print(json.dumps({
    "InstanceIds": [os.environ["SSM_INSTANCE_ID"]],
    "DocumentName": "AWS-RunShellScript",
    "Comment": "dub_partner deploy " + os.environ["IMAGE_TAG"],
    "TimeoutSeconds": 1800,
    "Parameters": {"commands": [os.environ["REMOTE_SCRIPT"]]},
}))
' > "$INPUT_FILE"
  COMMAND_ID=$(aws ssm send-command --region "$AWS_REGION" --cli-input-json "file://$INPUT_FILE" --query "Command.CommandId" --output text)
  rm -f "$INPUT_FILE"
  echo "    command: $COMMAND_ID"
  while true; do
    STATUS=$(aws ssm get-command-invocation --region "$AWS_REGION" --command-id "$COMMAND_ID" --instance-id "$SSM_INSTANCE_ID" --query "Status" --output text 2>/dev/null || echo Pending)
    case "$STATUS" in
      Pending|InProgress|Delayed) sleep 5 ;;
      *) break ;;
    esac
  done
  OUT=$(aws ssm get-command-invocation --region "$AWS_REGION" --command-id "$COMMAND_ID" --instance-id "$SSM_INSTANCE_ID" --query "StandardOutputContent" --output text)
  [ "$OUT" = "None" ] || printf '%s\n' "$OUT"
  ERR=$(aws ssm get-command-invocation --region "$AWS_REGION" --command-id "$COMMAND_ID" --instance-id "$SSM_INSTANCE_ID" --query "StandardErrorContent" --output text)
  [ "$ERR" = "None" ] || printf '%s\n' "$ERR" >&2
  if [ "$STATUS" != "Success" ]; then
    echo "✗ SSM command $COMMAND_ID finished with status $STATUS"
    exit 1
  fi
else
  step "[4/5] Deploying ${IMAGE_TAG} to ${EC2_HOST} (${ENVIRONMENT})"
  ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new "${EC2_USER}@${EC2_HOST}" bash -s <<< "$REMOTE_SCRIPT"
fi

# ---- 5. health check ----
# Goes through the environment's public URL (DNS -> ALB -> app), not
# http://$EC2_HOST:3000 directly: the EC2 security group only allows the app
# port from the ALB, so a direct check from an external machine always times
# out regardless of whether the deploy succeeded. This also verifies the whole
# path real users hit, not just "is the container up".
# The workspace dashboard host. /api/health sits under /api/ so it bypasses
# hostname routing and any of the four hosts would answer, but checking the
# dashboard host is what proves the path real users take.
# LIVE_URL comes from deploy/env/<env>.env (DP-10.4: it used to be hardcoded to
# production here, so a staging deploy health-checked production). Leave it
# empty on a host without a public URL (e.g. a freshly provisioned dev instance)
# to skip the check.
case "${LIVE_URL:-}" in
  ""|TODO*)
    step "[5/5] Health check skipped (no LIVE_URL configured for ${ENVIRONMENT})"
    ;;
  *)
    step "[5/5] Health check"
    sleep 5
    if curl -sf -o /dev/null -m 15 "${LIVE_URL}/api/health"; then
      echo
      echo -e "\033[1;32m✅ DEPLOYMENT SUCCESSFUL — ${IMAGE_TAG} live at: ${LIVE_URL}\033[0m"
    else
      echo
      echo -e "\033[1;31m✗ DEPLOYMENT FAILED — ${LIVE_URL}/api/health did not respond\033[0m"
      echo "  Check:    ssh -i \"$SSH_KEY\" ${EC2_USER}@${EC2_HOST} 'docker logs ${CONTAINER_NAME}'"
      echo "  Roll back: ./deploy/deploy.sh --env ${ENVIRONMENT} --rollback   # lists previous tags"
      exit 1
    fi
    ;;
esac
