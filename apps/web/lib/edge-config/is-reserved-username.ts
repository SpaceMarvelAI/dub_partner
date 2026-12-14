import {
  getConfigValues,
  isConfigStoreConfigured,
  toStringArray,
} from "./store";

/**
 * Only for dub.sh domain
 * Check if a username is reserved – should only be available on Pro+
 */
export const isReservedUsername = async (key: string) => {
  if (!isConfigStoreConfigured()) {
    return false;
  }

  const { values, unavailable } = await getConfigValues(["reservedUsernames"]);

  // store unreachable and nothing cached: fail open (see the failure policy in store.ts)
  if (unavailable) {
    return false;
  }

  return toStringArray(values.reservedUsernames).includes(key.toLowerCase());
};
