import { redis } from "@/lib/upstash";
import { createHash } from "crypto";

/**
 * Google Safe Browsing v4 Lookup API (DP-4.1).
 *
 * Scans destination URLs for malware / phishing / unwanted software before a
 * short link is created, so we never shorten a URL that Google already flags.
 * This is a platform-level concern: a single phishing campaign on a shared
 * short domain can get that domain blocklisted, breaking every customer's links
 * at once.
 *
 * Configuration (env):
 *   GOOGLE_SAFE_BROWSING_API_KEY  - required to enable the check. If unset, every
 *                                   lookup is a no-op that reports "safe", so local
 *                                   dev and tests keep working with no extra setup.
 *   SAFE_BROWSING_FAIL_CLOSED     - optional, "true" to reject links when the
 *                                   lookup itself fails (see the tradeoff below).
 *
 * FAIL-OPEN vs FAIL-CLOSED
 * ------------------------
 * We fail OPEN by default: if Google is down, rate-limits us, or the request
 * times out, the link is allowed through.
 *
 * The tradeoff: failing closed would block *all* link creation - the single most
 * important action in the product - for the entire duration of someone else's
 * incident, and Safe Browsing 429s are a routine occurrence once quota is tight.
 * Failing open instead accepts a bounded window in which a malicious URL can be
 * shortened. That window is covered by compensating controls rather than left
 * open: the existing edge-config domain/key blacklists still run synchronously,
 * and the async rescan (DP-4.2) re-evaluates destinations after creation and
 * feeds the quarantine flow (DP-4.3), which can disable a link after the fact.
 * Availability is the hard requirement; safety is enforced with a short delay.
 *
 * Operators who would rather reject than risk it can set
 * SAFE_BROWSING_FAIL_CLOSED=true.
 */

const SAFE_BROWSING_ENDPOINT =
  "https://safebrowsing.googleapis.com/v4/threatMatches:find";

// Aggressive: this runs inside the synchronous link-creation path. A slow
// lookup degrades to "unknown", which fails open rather than stalling the user.
const LOOKUP_TIMEOUT_MS = 1500;
const CACHE_READ_TIMEOUT_MS = 500;

// The Lookup API accepts up to 500 threatEntries per request.
const MAX_URLS_PER_REQUEST = 500;

// Window used to coalesce concurrent single-URL lookups into one batched
// request. Bulk link creation (POST /api/links/bulk) fans out through
// Promise.all, so every URL in the batch lands inside this window and costs a
// single Safe Browsing request instead of one per link.
const BATCH_WINDOW_MS = 10;

const CACHE_PREFIX = "safeBrowsing";

// Positive (threat) verdicts are cached for exactly as long as Google tells us
// to and never longer - caching a match past its cacheDuration produces false
// positives once a site is cleaned up.
const DEFAULT_POSITIVE_CACHE_TTL = 300;
const MAX_POSITIVE_CACHE_TTL = 3600;

// Negative (clean) verdicts carry no cacheDuration in the Lookup API response,
// so we pick one. An hour keeps quota usage sane for the long tail of
// repeatedly-shortened destinations; the DP-4.2 rescan cron is what catches a
// URL that turns malicious after we cached it as clean.
const NEGATIVE_CACHE_TTL = 3600;

const THREAT_TYPES = [
  "MALWARE",
  "SOCIAL_ENGINEERING",
  "UNWANTED_SOFTWARE",
  "POTENTIALLY_HARMFUL_APPLICATION",
];

export interface UrlThreatVerdict {
  safe: boolean;
  threatTypes: string[];
}

interface CachedVerdict {
  // kept short: these are written once per unique destination URL
  s: 0 | 1; // 1 = safe
  t?: string[]; // threat types, when not safe
}

const SAFE: UrlThreatVerdict = { safe: true, threatTypes: [] };

export const safeBrowsingEnabled = () =>
  Boolean(process.env.GOOGLE_SAFE_BROWSING_API_KEY);

const failClosed = () => process.env.SAFE_BROWSING_FAIL_CLOSED === "true";

const cacheKey = (url: string) =>
  `${CACHE_PREFIX}:${createHash("sha256").update(url).digest("base64url").slice(0, 24)}`;

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  fallback: T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// "300s" / "300.000s" -> 300
function parseCacheDuration(duration?: string): number {
  if (!duration) {
    return DEFAULT_POSITIVE_CACHE_TTL;
  }

  const seconds = Math.floor(Number(duration.replace(/s$/, "")));

  if (!Number.isFinite(seconds) || seconds <= 0) {
    return DEFAULT_POSITIVE_CACHE_TTL;
  }

  // clamp down only - never cache a match for longer than Google allows
  return Math.min(seconds, MAX_POSITIVE_CACHE_TTL);
}

/**
 * Checks a batch of URLs against Safe Browsing, using Redis as a verdict cache.
 *
 * Returns a verdict for every input URL. URLs we could not get an answer for
 * (API error / timeout / no API key) are reported according to the fail-open
 * policy documented above.
 *
 * Exported for reuse by the async rescan cron (DP-4.2), which can feed it a
 * page of existing links' destination URLs.
 */
export async function checkUrlsSafety(
  urls: string[],
): Promise<Map<string, UrlThreatVerdict>> {
  const results = new Map<string, UrlThreatVerdict>();
  const uniqueUrls = [...new Set(urls.filter(Boolean))];

  if (uniqueUrls.length === 0) {
    return results;
  }

  if (!safeBrowsingEnabled()) {
    // no-op when unconfigured (local dev, tests, self-hosters without a key)
    uniqueUrls.forEach((url) => results.set(url, SAFE));
    return results;
  }

  const unknown = failClosed()
    ? { safe: false, threatTypes: ["LOOKUP_UNAVAILABLE"] }
    : SAFE;

  // 1. read cached verdicts
  let uncached = uniqueUrls;

  try {
    const cached = await withTimeout(
      redis.mget<(CachedVerdict | null)[]>(...uniqueUrls.map(cacheKey)),
      CACHE_READ_TIMEOUT_MS,
      [],
    );

    uncached = uniqueUrls.filter((url, i) => {
      const verdict = cached?.[i];

      if (!verdict) {
        return true;
      }

      results.set(url, {
        safe: verdict.s === 1,
        threatTypes: verdict.t ?? [],
      });

      return false;
    });
  } catch (error) {
    // cache is an optimization, never a gate
    console.error("[safe-browsing] cache read failed", error);
  }

  if (uncached.length === 0) {
    return results;
  }

  // 2. look up the misses, up to MAX_URLS_PER_REQUEST per request
  for (let i = 0; i < uncached.length; i += MAX_URLS_PER_REQUEST) {
    const chunk = uncached.slice(i, i + MAX_URLS_PER_REQUEST);
    const matches = await lookup(chunk);

    if (matches === null) {
      // lookup failed - apply the fail-open/closed policy, and cache nothing
      chunk.forEach((url) => results.set(url, unknown));
      continue;
    }

    const toCache: { key: string; value: CachedVerdict; ttl: number }[] = [];
    const matchesByUrl = attributeMatches(chunk, matches);

    for (const url of chunk) {
      const urlMatches = matchesByUrl.get(url) ?? [];

      if (urlMatches.length === 0) {
        results.set(url, SAFE);
        toCache.push({
          key: cacheKey(url),
          value: { s: 1 },
          ttl: NEGATIVE_CACHE_TTL,
        });
        continue;
      }

      const threatTypes = [
        ...new Set(urlMatches.map((match) => match.threatType)),
      ];

      results.set(url, { safe: false, threatTypes });
      toCache.push({
        key: cacheKey(url),
        value: { s: 0, t: threatTypes },
        // honour the shortest cacheDuration Google returned for this URL
        ttl: Math.min(
          ...urlMatches.map((match) => parseCacheDuration(match.cacheDuration)),
        ),
      });
    }

    try {
      const pipeline = redis.pipeline();
      toCache.forEach(({ key, value, ttl }) =>
        pipeline.set(key, value, { ex: ttl }),
      );
      await pipeline.exec();
    } catch (error) {
      console.error("[safe-browsing] cache write failed", error);
    }
  }

  return results;
}

interface ThreatMatch {
  threatType: string;
  cacheDuration?: string;
  threat?: { url?: string };
}

// Google echoes the submitted URL back in threat.url, but it may return a
// canonicalized form instead, so match loosely before giving up.
function normalizeUrl(url: string) {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.toString().toLowerCase();
  } catch {
    return url.toLowerCase();
  }
}

function attributeMatches(urls: string[], matches: ThreatMatch[]) {
  const byUrl = new Map<string, ThreatMatch[]>();

  if (matches.length === 0) {
    return byUrl;
  }

  const byNormalized = new Map(urls.map((url) => [normalizeUrl(url), url]));

  for (const match of matches) {
    const matchedUrl = match.threat?.url;
    const url =
      (matchedUrl && urls.includes(matchedUrl)
        ? matchedUrl
        : matchedUrl && byNormalized.get(normalizeUrl(matchedUrl))) ??
      // a single-URL request can only be about that URL
      (urls.length === 1 ? urls[0] : undefined);

    if (!url) {
      console.error(
        `[safe-browsing] could not attribute threat match to a submitted URL: ${matchedUrl}`,
      );
      continue;
    }

    byUrl.set(url, [...(byUrl.get(url) ?? []), match]);
  }

  return byUrl;
}

// Returns the raw matches, or null if the lookup could not be completed.
async function lookup(urls: string[]): Promise<ThreatMatch[] | null> {
  try {
    const response = await fetch(
      `${SAFE_BROWSING_ENDPOINT}?key=${process.env.GOOGLE_SAFE_BROWSING_API_KEY}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
        body: JSON.stringify({
          client: {
            clientId: "dub",
            clientVersion: "1.0.0",
          },
          threatInfo: {
            threatTypes: THREAT_TYPES,
            platformTypes: ["ANY_PLATFORM"],
            threatEntryTypes: ["URL"],
            threatEntries: urls.map((url) => ({ url })),
          },
        }),
      },
    );

    if (!response.ok) {
      console.error(
        `[safe-browsing] lookup failed with status ${response.status}`,
      );
      return null;
    }

    const data = (await response.json()) as { matches?: ThreatMatch[] };

    // an empty object means "none of these URLs are known threats"
    return data.matches ?? [];
  } catch (error) {
    console.error("[safe-browsing] lookup errored", error);
    return null;
  }
}

/**
 * Micro-batching: concurrent single-URL callers inside the same short window
 * share one Safe Browsing request. This is what makes bulk link creation cheap
 * without the bulk route needing to know anything about Safe Browsing.
 */
let pending: Map<string, ((verdict: UrlThreatVerdict) => void)[]> | null = null;
let pendingTimer: ReturnType<typeof setTimeout> | null = null;

function flushPending() {
  const batch = pending;
  pending = null;
  pendingTimer = null;

  if (!batch) {
    return;
  }

  const urls = [...batch.keys()];

  checkUrlsSafety(urls)
    .then((verdicts) => {
      batch.forEach((resolvers, url) =>
        resolvers.forEach((resolve) => resolve(verdicts.get(url) ?? SAFE)),
      );
    })
    .catch((error) => {
      console.error("[safe-browsing] batch failed", error);
      batch.forEach((resolvers) =>
        resolvers.forEach((resolve) => resolve(SAFE)),
      );
    });
}

function enqueue(url: string): Promise<UrlThreatVerdict> {
  return new Promise((resolve) => {
    if (!pending) {
      pending = new Map();
    }

    const resolvers = pending.get(url);

    if (resolvers) {
      resolvers.push(resolve);
    } else {
      pending.set(url, [resolve]);
    }

    if (!pendingTimer) {
      pendingTimer = setTimeout(flushPending, BATCH_WINDOW_MS);
    }
  });
}

/**
 * Returns true if the destination URL is a known malware / phishing / unwanted
 * software URL. Never throws: an unavailable lookup resolves per the
 * fail-open policy above.
 */
export async function isMaliciousUrl(url: string): Promise<boolean> {
  if (!url || !safeBrowsingEnabled()) {
    return false;
  }

  const verdict = await enqueue(url);

  return !verdict.safe;
}
