import {
  compileListRegex,
  getConfigValues,
  isConfigStoreConfigured,
  toStringArray,
} from "./store";

export const isBlacklistedDomain = async (domain: string): Promise<boolean> => {
  if (!domain) {
    return false;
  }

  // no store configured (e.g. local dev with no Upstash/Edge Config) — same no-op
  // the Edge Config version did when EDGE_CONFIG was unset
  if (!isConfigStoreConfigured()) {
    return false;
  }

  const { values, unavailable } = await getConfigValues([
    "domains",
    "terms",
    "whitelistedDomains",
  ]);

  // store unreachable and nothing cached: fail open (see the failure policy in store.ts)
  if (unavailable) {
    return false;
  }

  const blacklistedDomains = toStringArray(values.domains);
  const blacklistedTerms = toStringArray(values.terms);
  const whitelistedDomains = toStringArray(values.whitelistedDomains);

  // order matters and matches the original: whitelist wins over both lists below
  if (whitelistedDomains.includes(domain)) {
    console.log("Domain is whitelisted", domain);
    return false;
  }

  if (blacklistedDomains.includes(domain)) {
    return true;
  }

  // terms are matched as an unanchored substring regex, with regex metacharacters
  // escaped — identical to the Edge Config implementation.
  //
  // One deliberate difference: compileListRegex returns null for an empty terms
  // list. The original built `new RegExp("")` in that case, which matches every
  // string and would have blocklisted EVERY domain. That never fired on Vercel
  // because `terms` was always populated, but an unseeded Redis key makes it
  // reachable here, so an empty list now means "no terms configured".
  const blacklistedTermsRegex = compileListRegex({
    patterns: blacklistedTerms,
    escape: true,
  });

  if (blacklistedTermsRegex?.test(domain)) {
    return true;
  }

  return false;
};
