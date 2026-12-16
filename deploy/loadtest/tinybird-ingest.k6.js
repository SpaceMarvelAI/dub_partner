// k6 Tinybird ingestion test at the same rate as the redirect test (DP-13.2).
//
// The app records every click with one POST per click to
// /v0/events?name=dub_click_events&wait=true (apps/web/lib/tinybird/record-click.ts).
// This sends that exact request shape at RPS for DURATION, tagged so it is
// separable and deletable, then in teardown polls the Query API until the rows
// land or DRAIN_SECONDS passes, and reports sent vs landed vs backlog.
//
// ONLY against a STAGING Tinybird workspace token. Never the prod workspace.
//
//   TINYBIRD_API_URL  e.g. https://api.tinybird.co (workspace region host)
//   TINYBIRD_TOKEN    staging workspace token: APPEND on dub_click_events + read
//   RPS=100  DURATION=5m  DRAIN_SECONDS=120
//
//   k6 run deploy/loadtest/tinybird-ingest.k6.js -e TINYBIRD_API_URL=... -e TINYBIRD_TOKEN=... -e RPS=100
//
// Use the RPS the redirect test sustained (DP-13.1) so the two results compose.
// Cleanup afterwards (staging only):
//   DELETE FROM dub_click_events WHERE workspace_id = '<RUN_ID>'  via the
//   Tinybird /v0/datasources/dub_click_events/delete API.
import http from "k6/http";
import { check, sleep } from "k6";

const API = __ENV.TINYBIRD_API_URL;
const TOKEN = __ENV.TINYBIRD_TOKEN;
if (!API || !TOKEN) throw new Error("Set TINYBIRD_API_URL and TINYBIRD_TOKEN.");

const RPS = Number(__ENV.RPS || 100);
const DURATION_S = parseDuration(__ENV.DURATION || "5m");
const DRAIN_S = Number(__ENV.DRAIN_SECONDS || 120);
const RUN_ID = __ENV.RUN_ID || `loadtest-${Date.now()}`;

function parseDuration(d) {
  const m = /^(\d+)(s|m)$/.exec(d);
  if (!m) throw new Error("DURATION like 90s or 5m");
  return Number(m[1]) * (m[2] === "m" ? 60 : 1);
}

export const options = {
  scenarios: {
    ingest: {
      executor: "constant-arrival-rate",
      rate: RPS,
      timeUnit: "1s",
      duration: `${DURATION_S}s`,
      preAllocatedVUs: 100,
      maxVUs: 1000,
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.001"],
    http_req_duration: ["p(99)<1000"], // wait=true acks after the row is durable
    dropped_iterations: ["count==0"],
  },
};

export function setup() {
  return { runId: RUN_ID };
}

export default function (data) {
  const body = JSON.stringify({
    timestamp: new Date().toISOString(),
    click_id: `${data.runId}-${__VU}-${__ITER}`,
    workspace_id: data.runId, // the marker teardown counts and cleanup deletes
    link_id: "loadtest_link",
    domain: "loadtest.invalid",
    key: "k",
    url: "https://example.com",
    ip: "",
    continent: "AS", country: "IN", region: "KA", city: "Bengaluru",
    latitude: "0", longitude: "0", vercel_region: "",
    device: "Desktop", device_vendor: "Unknown", device_model: "Unknown",
    browser: "Chrome", browser_version: "1", engine: "Blink", engine_version: "1",
    os: "Linux", os_version: "1", cpu_architecture: "amd64", ua: "k6-loadtest",
    bot: 0, qr: 0, referer: "(direct)", referer_url: "(direct)", trigger: "link",
  });
  const res = http.post(`${API}/v0/events?name=dub_click_events&wait=true`, body, {
    headers: { Authorization: `Bearer ${TOKEN}` },
    tags: { name: "ingest" },
  });
  check(res, { "ingest 2xx": (r) => r.status >= 200 && r.status < 300 });
}

export function teardown(data) {
  const expected = RPS * DURATION_S;
  const q = encodeURIComponent(
    `SELECT count() AS n FROM dub_click_events WHERE workspace_id = '${data.runId}' FORMAT JSON`,
  );
  let landed = 0;
  for (let waited = 0; waited <= DRAIN_S; waited += 10) {
    const r = http.get(`${API}/v0/sql?q=${q}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    landed = r.status === 200 ? Number(r.json("data.0.n")) : landed;
    if (landed >= expected) break;
    sleep(10);
  }
  const backlog = expected - landed;
  console.log(
    `ingest result run=${data.runId} expected=${expected} landed=${landed} backlog=${backlog} ` +
      `(${((100 * landed) / expected).toFixed(2)}%) after up to ${DRAIN_S}s drain`,
  );
  // Fail loudly: a non-empty backlog means analytics would under-report.
  if (backlog > 0) throw new Error(`Ingestion fell behind: ${backlog} events not landed after ${DRAIN_S}s`);
}
