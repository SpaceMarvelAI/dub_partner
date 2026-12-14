import "dotenv-flow/config";

import {
  CONFIG_KEYS,
  ConfigKey,
  configRedisKey,
  readConfigValue,
  writeConfigValue,
} from "@/lib/edge-config/store";
import { readFileSync } from "fs";
import { resolve } from "path";

/**
 * Seeds / inspects the Redis-backed replacement for Vercel Edge Config.
 *
 *   pnpm script seed-edge-config                        # print what's in the store
 *   pnpm script seed-edge-config --file ./lists.json    # merge lists into the store
 *   pnpm script seed-edge-config --file ./lists.json --replace   # overwrite instead
 *   pnpm script seed-edge-config --init                 # create missing lists as empty
 *
 * The JSON file holds any subset of the known keys, e.g.
 *
 *   {
 *     "domains": ["phishing-example.com"],
 *     "terms": ["free-crypto", "login-verify"],
 *     "whitelistedDomains": ["github.com"],
 *     "emails": ["^spammer@", "@disposable\\.test$"],
 *     "keys": ["^admin$"],
 *     "reservedUsernames": ["dub", "admin"],
 *     "betaFeatures": { "noProrationUpgrade": ["ws_123", "acme"] },
 *     "partnerBetaFeatures": { "postbacks": ["pn_123"] }
 *   }
 *
 * Note `emails` and `keys` entries are regex patterns (matched case-insensitively);
 * `terms` and `emailDomainTerms` are literal substrings and are escaped for you.
 *
 * Writes always go to Redis. Reads come from Vercel Edge Config when EDGE_CONFIG is
 * set, so running this on a machine that still has EDGE_CONFIG configured migrates
 * the existing Edge Config lists into Redis (merge mode) rather than starting empty.
 *
 * Careful with `betaFeatures` / `partnerBetaFeatures`: while those keys are absent
 * the app hands out every beta feature (the self-host/dev default). Writing them —
 * even as `{}` — switches flags to strict mode.
 */

const OBJECT_KEYS: ConfigKey[] = ["betaFeatures", "partnerBetaFeatures"];

const args = process.argv.slice(2);

const flag = (name: string) => args.includes(name);

const option = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const mergeArrays = (existing: unknown, incoming: unknown[]) =>
  Array.from(
    new Set([...(Array.isArray(existing) ? existing : []), ...incoming]),
  );

const mergeObjects = (existing: unknown, incoming: Record<string, unknown>) => {
  const merged: Record<string, unknown> = isPlainObject(existing)
    ? { ...existing }
    : {};

  for (const [feature, ids] of Object.entries(incoming)) {
    merged[feature] = Array.isArray(ids)
      ? mergeArrays(merged[feature], ids)
      : ids;
  }

  return merged;
};

const describe = (value: unknown) => {
  if (value === null || value === undefined) return "(not set)";
  if (Array.isArray(value))
    return `${value.length} item(s)${value.length ? `: ${value.slice(0, 5).join(", ")}${value.length > 5 ? ", …" : ""}` : ""}`;
  if (isPlainObject(value)) return JSON.stringify(value);
  return String(value);
};

const print = async () => {
  console.log("\nCurrent config store contents:\n");

  for (const key of CONFIG_KEYS) {
    const value = await readConfigValue(key);
    console.log(`  ${configRedisKey(key).padEnd(32)} ${describe(value)}`);
  }

  console.log("");
};

async function main() {
  if (
    !process.env.UPSTASH_REDIS_REST_URL ||
    !process.env.UPSTASH_REDIS_REST_TOKEN
  ) {
    throw new Error(
      "UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN must be set to seed the config store.",
    );
  }

  const file = option("--file");
  const replace = flag("--replace");
  const init = flag("--init");

  if (!file && !init) {
    await print();
    console.log(
      "Nothing written. Pass --file <path.json> to seed, or --init to create empty lists.\n",
    );
    return;
  }

  const updates = new Map<ConfigKey, unknown>();

  if (init) {
    for (const key of CONFIG_KEYS) {
      if (OBJECT_KEYS.includes(key)) {
        // deliberately skipped: writing these disables the "all beta features on"
        // default for self-hosted installs
        continue;
      }

      if ((await readConfigValue(key)) == null) {
        updates.set(key, []);
      }
    }
  }

  if (file) {
    const parsed = JSON.parse(readFileSync(resolve(file), "utf8")) as Record<
      string,
      unknown
    >;

    for (const [key, incoming] of Object.entries(parsed)) {
      if (!CONFIG_KEYS.includes(key as ConfigKey)) {
        console.warn(`Skipping unknown key "${key}"`);
        continue;
      }

      const configKey = key as ConfigKey;
      const existing = replace ? undefined : await readConfigValue(configKey);

      if (Array.isArray(incoming)) {
        updates.set(
          configKey,
          replace ? incoming : mergeArrays(existing, incoming),
        );
      } else if (isPlainObject(incoming)) {
        updates.set(
          configKey,
          replace ? incoming : mergeObjects(existing, incoming),
        );
      } else {
        console.warn(`Skipping "${key}": expected an array or an object`);
      }
    }
  }

  for (const [key, value] of updates) {
    await writeConfigValue(key, value);
    console.log(`Wrote ${configRedisKey(key)} → ${describe(value)}`);
  }

  if (updates.size === 0) {
    console.log("Nothing to write.");
  }

  await print();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
