# Capacity plan: instance size, ASG vs single EC2 (DP-13.3)

Status: draft. Numbers marked TBD come from the k6 runs (`deploy/loadtest/`,
DP-13.1 / DP-13.2) and must be filled in before this is signed off.

## Current state

One EC2 host behind one ALB, one RDS MySQL, app runs as one Docker container
(`deploy/deploy.sh` stops and restarts it in place). Redirects, the dashboard,
the partner portal and admin all share that single process/host.

## Sizing method

1. Run `deploy/loadtest/redirect.k6.js` against staging with staging sized
   identically to prod (DP-10.1 uses the same instance type/DB class). Record the
   RPS at which p99 > 300 ms or errors > 1% (the breaking point), and CPU /
   memory / RDS connections at that point (CloudWatch + `docker stats`).
2. Run `tinybird-ingest.k6.js` at the same RPS. Record the backlog.
3. Target steady-state peak at <= 50% of the breaking point (headroom for deploy
   restarts and a 2x traffic spike). Peak today: TBD (ALB `RequestCount` max over
   30 days).

| Measure | Value |
|---|---|
| Breaking point, current type (RPS) | TBD |
| Peak production RPS (30d) | TBD |
| Headroom ratio (breaking / peak) | TBD; need >= 2.0 |
| Tinybird backlog at breaking RPS | TBD |

Decision rule: if headroom >= 2.0, keep the instance type. Otherwise go one
size up in the same family (t3.medium -> t3.large -> m6i.large); the redirect
path is CPU-bound Node, so prefer more vCPU over more memory. Avoid burstable
(t3) once sustained CPU > 40%: credit exhaustion shows up as a cliff, not a ramp.

## Single EC2 vs Auto Scaling Group

The single instance is a SPOF: every deploy 502s for ~30-60 s, and a host
failure is an outage until a human or auto-recover acts (`setup-monitoring.sh`
sets recover on system-status failure, which helps hardware faults only).

Recommendation: move to an ASG of **2 instances minimum across 2 AZs** behind the
existing ALB, min 2 / desired 2 / max 4, scale on `ALBRequestCountPerTarget`
(or CPU 60%). Reasons: rolling deploys with zero 502s, AZ-failure tolerance, and
the capacity headroom above for free. Prerequisites:

- Bake an AMI (or launch template + user-data) with docker, `ps-net` and the
  ps-http-sim sidecar; today these are manual (`deploy/user-data.sh` only
  installs docker).
- `.env` from SSM Parameter Store at boot, not a hand-placed `~/.env`.
- Replace `deploy.sh`'s SSH-to-one-host step with an ASG instance refresh
  (or SSM RunCommand across the group). Migrations (`prisma:push`) stay a
  separate manual step.
- Cron invoker already hits the ALB over HTTPS, so it is unaffected.
- RDS connection budget: connections scale with instance count; check
  `DatabaseConnections` alarm (setup-rds-alarms.sh) against max_connections.
- Cost: roughly doubles EC2 spend; RDS unchanged. Cheaper interim: keep one
  instance and add a second as a warm standby registered in the target group.

## Ownership

| Item | Owner | Date |
|---|---|---|
| Fill TBDs from load tests | TBD (infra) | TBD |
| Decide ASG vs standby | TBD | TBD |
| Eliminate single-instance SPOF | TBD | TBD |

The last row is the acceptance criterion: the SPOF needs a named owner and a
date. Fill it in when this is reviewed; until then this doc does not satisfy it.
