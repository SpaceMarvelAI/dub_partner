# Request and middleware logs (DP-11.4)

Decision: ship container stdout to **CloudWatch Logs** (not Axiom).

Why: the app's logger (`apps/web/lib/axiom/server.ts`) already falls back to a
`ConsoleTransport` when `AXIOM_DATASET` / `AXIOM_TOKEN` are unset, so request
logs and `onRequestError` (`instrumentation.ts`) already print to stdout. Axiom
needs a new vendor account and token; CloudWatch needs one IAM permission on a
box that is already in AWS. No app code changes.

## What changed

`deploy/deploy.sh` now starts the container with the Docker `awslogs` driver:
group `/dub/<CONTAINER_NAME>`, region `$AWS_REGION`, group auto-created.

## One-time setup on EC2

1. Add this to the EC2 instance role (the Docker daemon uses it):
   `logs:CreateLogGroup`, `logs:CreateLogStream`, `logs:PutLogEvents`,
   `logs:DescribeLogStreams` on `arn:aws:logs:<region>:<account>:log-group:/dub/*:*`.
2. Redeploy (`deploy/deploy.sh`) so the container is recreated with the driver.
   If the role lacks permission the container fails to start with an
   "AccessDeniedException" - fix the role and redeploy.
3. Optional: `aws logs put-retention-policy --log-group-name /dub/<name> --retention-in-days 30`.

## Searching

CloudWatch Logs Insights, group `/dub/<name>`, e.g.
`fields @timestamp, @message | filter @message like /"level":"error"/ | sort @timestamp desc`.
Note: with the awslogs driver `docker logs` on the box no longer works
(driver does not support reads on older Docker); use CloudWatch or the console.

## Switching to Axiom later

Set `AXIOM_DATASET` and `AXIOM_TOKEN` in the env file; no code change.
