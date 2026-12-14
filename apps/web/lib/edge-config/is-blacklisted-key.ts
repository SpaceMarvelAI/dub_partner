import {
  compileListRegex,
  getConfigValues,
  isConfigStoreConfigured,
  toStringArray,
} from "./store";

export const isBlacklistedKey = async (key: string) => {
  if (!isConfigStoreConfigured()) {
    return false;
  }

  const { values, unavailable } = await getConfigValues(["keys"]);

  // store unreachable and nothing cached: fail open (see the failure policy in store.ts)
  if (unavailable) {
    return false;
  }

  // entries are regex patterns (not literals), so they are intentionally not escaped
  const blacklistedKeysRegex = compileListRegex({
    patterns: toStringArray(values.keys),
    flags: "i",
  });

  return blacklistedKeysRegex?.test(key) ?? false;
};
