import { redis } from "@/lib/upstash/redis";
import { getAll } from "@vercel/edge-config";

/**
 * Backing store for the lists that used to live in Vercel Edge Config
 * (blocklists, allowlists and beta feature flags).
 *
 * This fork is self-hosted on AWS EC2, where Vercel Edge Config does not exist:
 * `EDGE_CONFIG` is empty, so every `is-blacklisted-*` helper used to short-circuit
 * to `false` and blocklisting was effectively off in production. The lists now
 * live in Upstash Redis — the store the rest of the app already depends on.
 *
 * `@vercel/edge-config` is kept as the *first* choice when `EDGE_CONFIG` is set,
 * so a Vercel deployment (and upstream Dub) behaves exactly as before. That is
 * deliberate: this repo tracks upstream, several files outside lib/edge-config/
 * still import `@vercel/edge-config` directly (lib/email/get-email-domain-block-flags.ts,
 * lib/api/domains/claim-dot-link-domain.ts), and keeping the dependency means the
 * change is additive rather than a structural rewrite that conflicts on every merge.
 *
 * Redis layout: one key per list, `edgeConfig:<name>`, holding a JSON array (or,
 * for `betaFeatures`/`partnerBetaFeatures`, a JSON object). Values never expire —
 * this is a source of truth, not a cache. Seed and inspect with
 * `pnpm script seed-edge-config`; `updateConfig()` appends to a list at runtime.
 *
 * -----------------------------------------------------------------------------
 * FAILURE POLICY: FAIL OPEN, with a last-known-good fallback.
 *
 * The previous implementation failed open silently (bare `try {} catch { return false }`).
 * We keep failing open, but deliberately rather than accidentally, because:
 *
 *   1. These lists are abuse mitigation, not authorization. Failing closed would
 *      mean a Redis blip blocks ALL link creation (process-link), ALL sign-ins
 *      (lib/auth/options.ts calls isBlacklistedEmail on every sign-in) and partner
 *      profile updates — a cache outage would become a total product outage, which
 *      is a far worse incident than a few spam links that can be banned afterwards.
 *   2. Real enforcement still survives short outages: a successful read is cached
 *      in-process and, when the store errors, the last-known-good value keeps being
 *      served for up to STALE_TTL instead of silently degrading to "allow all".
 *   3. Failures are logged loudly (the old code swallowed them), so an outage is
 *      visible rather than invisible.
 *
 * The single exception is the feature flags, which fail CLOSED (all flags off) when
 * the store is unreachable — see get-feature-flags.ts.
 * -----------------------------------------------------------------------------
 */

export const CONFIG_KEYS = [
  "domains",
  "whitelistedDomains",
  "terms",
  "referrers",
  "keys",
  "whitelist",
  "emails",
  "emailDomainTerms",
  // not read by this module, but kept here so the seeding script can manage it and
  // lib/api/domains/claim-dot-link-domain.ts can be moved over without a new store
  "customDomainTerms",
  "reserved",
  "reservedUsernames",
  "partnersPortal",
  "betaFeatures",
  "partnerBetaFeatures",
] as const;

export type ConfigKey = (typeof CONFIG_KEYS)[number];

const REDIS_KEY_PREFIX = "edgeConfig";

// how long a successful read is served from the in-process cache
const CACHE_TTL = 60 * 1000;

// how long a previously read value may still be served once the store errors
const STALE_TTL = 24 * 60 * 60 * 1000;

// after a failed read, don't hammer the store again for this long. Keeps a store
// outage from adding the client's retry/backoff time to every single link
// creation and sign-in.
const FAILURE_COOLDOWN = 5 * 1000;

export const configRedisKey = (key: ConfigKey) => `${REDIS_KEY_PREFIX}:${key}`;

const hasVercelEdgeConfig = () => Boolean(process.env.EDGE_CONFIG);

const hasRedis = () =>
  Boolean(
    process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN,
  );

/**
 * Whether any config store is reachable at all. When false (e.g. local dev with
 * neither Edge Config nor Upstash) every helper keeps its previous no-op behaviour.
 */
export const isConfigStoreConfigured = () =>
  hasVercelEdgeConfig() || hasRedis();

type CacheEntry = {
  value: unknown;
  readAt: number;
};

// in-process cache. These helpers sit in the hot path of link creation and
// sign-in, so we don't want a store round trip per call; Redis is the source of
// truth and a ≤60s propagation delay for a blocklist entry is acceptable.
const cache = new Map<ConfigKey, CacheEntry>();

// coalesces concurrent refreshes of the same key set into a single read
const inflight = new Map<string, Promise<void>>();

// set when a read fails; no further reads are attempted until it passes
let retryAfter = 0;

export type ConfigValues = {
  values: Partial<Record<ConfigKey, unknown>>;
  /**
   * True when at least one requested key could not be read AND no (stale) cached
   * value was available — i.e. we genuinely don't know. Distinct from a key that
   * simply isn't set in the store, which comes back as `undefined` with
   * `unavailable: false`.
   */
  unavailable: boolean;
};

const readFromRedis = async (keys: ConfigKey[]): Promise<unknown[]> => {
  const values = await redis.mget<unknown[]>(keys.map(configRedisKey));
  return keys.map((_key, i) => values?.[i] ?? undefined);
};

const readFromEdgeConfig = async (keys: ConfigKey[]): Promise<unknown[]> => {
  const items = await getAll<Record<string, unknown>>(keys as string[]);
  return keys.map((key) => items?.[key]);
};

const read = async (keys: ConfigKey[]) => {
  try {
    const values = hasVercelEdgeConfig()
      ? await readFromEdgeConfig(keys)
      : await readFromRedis(keys);

    const readAt = Date.now();
    keys.forEach((key, i) => cache.set(key, { value: values[i], readAt }));
    retryAfter = 0;
  } catch (e) {
    // deliberately leave the existing cache entries untouched so the previous
    // values keep being served while the store is down (see failure policy above)
    retryAfter = Date.now() + FAILURE_COOLDOWN;
    console.error(
      `[edge-config] failed to read ${keys.join(", ")} from the config store:`,
      e,
    );
  }
};

const refresh = async (keys: ConfigKey[]) => {
  const dedupeKey = [...keys].sort().join(",");

  let pending = inflight.get(dedupeKey);

  if (!pending) {
    pending = read(keys).finally(() => inflight.delete(dedupeKey));
    inflight.set(dedupeKey, pending);
  }

  await pending;
};

/**
 * Reads one or more config values, served from the in-process cache when fresh.
 */
export const getConfigValues = async (
  keys: ConfigKey[],
): Promise<ConfigValues> => {
  if (!isConfigStoreConfigured()) {
    return { values: {}, unavailable: true };
  }

  const now = Date.now();

  const stale = keys.filter((key) => {
    const entry = cache.get(key);
    return !entry || now - entry.readAt > CACHE_TTL;
  });

  if (stale.length > 0 && now >= retryAfter) {
    await refresh(stale);
  }

  const values: Partial<Record<ConfigKey, unknown>> = {};
  const staleCutoff = Date.now() - STALE_TTL;
  let unavailable = false;

  for (const key of keys) {
    const entry = cache.get(key);

    if (!entry || entry.readAt < staleCutoff) {
      unavailable = true;
      continue;
    }

    values[key] = entry.value;
  }

  return { values, unavailable };
};

/**
 * Reads a single value straight from the store, bypassing the in-process cache.
 * For writers (updateConfig, the seeding script) that must not union onto a stale list.
 */
export const readConfigValue = async (key: ConfigKey): Promise<unknown> => {
  if (hasVercelEdgeConfig()) {
    return (await readFromEdgeConfig([key]))[0];
  }

  if (!hasRedis()) {
    return undefined;
  }

  return await redis.get(configRedisKey(key));
};

/**
 * Writes a value to Redis. No-op (returns false) when Upstash isn't configured —
 * Vercel Edge Config is written through its own API, see update.ts.
 */
export const writeConfigValue = async (key: ConfigKey, value: unknown) => {
  if (!hasRedis()) {
    return false;
  }

  await redis.set(configRedisKey(key), value);

  // keep this process consistent with what it just wrote; other instances pick
  // the change up within CACHE_TTL
  cache.set(key, { value, readAt: Date.now() });

  return true;
};

/** Drops the in-process cache. Only useful for scripts and tests. */
export const clearConfigCache = () => {
  cache.clear();
};

export const toStringArray = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === "string" && item.length > 0,
      )
    : [];

// escapes regex special characters — same expression the Edge Config version used
export const escapeRegex = (term: string) =>
  term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const regexCache = new Map<string, RegExp>();

/**
 * Compiles a list of patterns into one alternation regex, memoized because the
 * lists can be long and these run per link creation / per sign-in.
 *
 * Returns null for an empty list: `new RegExp("")` matches EVERY string, so an
 * empty or unseeded list would otherwise blocklist everything. The Edge Config
 * version was only safe from this because callers checked `length === 0` first
 * (is-blacklisted-domain.ts did not — see the note there).
 */
export const compileListRegex = ({
  patterns,
  escape = false,
  flags = "",
}: {
  patterns: string[];
  escape?: boolean;
  flags?: string;
}): RegExp | null => {
  if (patterns.length === 0) {
    return null;
  }

  const source = (escape ? patterns.map(escapeRegex) : patterns).join("|");
  const cacheKey = `${flags}:${source}`;

  const cached = regexCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  let regex: RegExp;

  try {
    regex = new RegExp(source, flags);
  } catch (e) {
    // an operator-authored list can contain an invalid pattern; don't take the
    // request down for it (fail open, consistent with the policy above)
    console.error(`[edge-config] invalid blocklist pattern: ${source}`, e);
    return null;
  }

  // the lists are few and change rarely; this is just a guard against unbounded growth
  if (regexCache.size > 32) {
    regexCache.clear();
  }

  regexCache.set(cacheKey, regex);

  return regex;
};
