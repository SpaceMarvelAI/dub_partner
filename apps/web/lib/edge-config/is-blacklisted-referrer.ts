import { getDomainWithoutWWW } from "@dub/utils";
import {
  getConfigValues,
  isConfigStoreConfigured,
  toStringArray,
} from "./store";

/**
 * Note this list is an ALLOW list: a referrer is "blacklisted" unless it appears in
 * `referrers`. That inversion makes the failure modes dangerous, so unlike the other
 * helpers an empty/missing list is treated as "no allowlist configured" (nothing is
 * blocked) rather than "block everything" — otherwise an unseeded Redis key would
 * reject every referrer. The Edge Config version got this wrong in two ways: a read
 * error produced `[]` and therefore blocked everything, while an unset EDGE_CONFIG
 * blocked nothing.
 */
export const isBlacklistedReferrer = async (referrer: string | null) => {
  if (!isConfigStoreConfigured()) {
    return false;
  }

  const hostname = referrer ? getDomainWithoutWWW(referrer) : "(direct)";

  const { values, unavailable } = await getConfigValues(["referrers"]);

  // store unreachable and nothing cached: fail open (see the failure policy in store.ts)
  if (unavailable) {
    return false;
  }

  const referrers = toStringArray(values.referrers);

  if (referrers.length === 0) {
    return false;
  }

  // an unparseable referrer has no hostname, so it can never be on the allowlist
  return !hostname || !referrers.includes(hostname);
};
