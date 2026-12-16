// k6 redirect load test with a p99 budget (DP-13.1).
//
// Hits real short links on STAGING (never prod) and finds the breaking point by
// stepping the arrival rate up until the p99 budget or error budget is blown.
// Open-model executor (ramping-arrival-rate): load is applied at a fixed RPS
// regardless of response time, so a slow server cannot throttle the test and
// hide its own breaking point (closed-model VUs would).
//
//   BASE_URL   required, e.g. https://stg-partners.spacemarvel.com is NOT a
//              short-link host; use the staging short domain's URL
//   LINKS      required, comma-separated paths that exist on staging: "/abc,/def"
//              (seed them first, DP-10.6). Several, so Redis cache hits and
//              misses both get exercised.
//   HOST       optional Host header override (hit the ALB DNS name directly)
//   START_RPS=20 STEP_RPS=40 STEPS=6 STEP_DURATION=1m   ramp shape
//   P99_MS=300   redirect p99 budget (the ALB alarm in DP-11.7 is 500ms)
//
//   k6 run deploy/loadtest/redirect.k6.js -e BASE_URL=https://short.stg... -e LINKS=/a,/b
//
// Output: pass/fail on the thresholds; the breaking point is the first step at
// which the "abortOnFail" threshold trips — k6 prints the time it aborted, and
// the rate at that moment is START_RPS + STEP_RPS * floor(elapsed / STEP_DURATION).
// Run it from a box in the same region (not a laptop) or you measure your wifi.
import http from "k6/http";
import { check } from "k6";

const BASE_URL = __ENV.BASE_URL;
const LINKS = (__ENV.LINKS || "").split(",").filter(Boolean);
if (!BASE_URL || LINKS.length === 0) {
  throw new Error("Set BASE_URL and LINKS (see header).");
}
if (/\/\/(partners|portal|admin)\.spacemarvel\.com/.test(BASE_URL)) {
  throw new Error("Refusing to load-test a production host.");
}

const start = Number(__ENV.START_RPS || 20);
const step = Number(__ENV.STEP_RPS || 40);
const steps = Number(__ENV.STEPS || 6);
const stepDur = __ENV.STEP_DURATION || "1m";
const p99 = Number(__ENV.P99_MS || 300);

export const options = {
  scenarios: {
    redirect: {
      executor: "ramping-arrival-rate",
      startRate: start,
      timeUnit: "1s",
      preAllocatedVUs: 200,
      maxVUs: 2000,
      stages: Array.from({ length: steps }, (_, i) => ({
        target: start + step * (i + 1),
        duration: stepDur,
      })),
    },
  },
  thresholds: {
    // abortOnFail: stop at the first breach — that moment IS the breaking point.
    http_req_duration: [{ threshold: `p(99)<${p99}`, abortOnFail: true, delayAbortEval: "20s" }],
    http_req_failed: [{ threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "20s" }],
    // Arrivals k6 could not start (VU pool exhausted) mean the target, not the
    // server, was the bottleneck — treat as a failed run.
    dropped_iterations: ["count==0"],
  },
};

export default function () {
  const path = LINKS[Math.floor(Math.random() * LINKS.length)];
  const res = http.get(`${BASE_URL}${path}`, {
    redirects: 0, // measure the redirect itself, not the destination
    headers: __ENV.HOST ? { Host: __ENV.HOST } : {},
    tags: { name: "redirect" },
  });
  check(res, { "is 3xx with Location": (r) => r.status >= 300 && r.status < 400 && !!r.headers["Location"] });
}
