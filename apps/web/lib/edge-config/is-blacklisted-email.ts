import {
  compileListRegex,
  getConfigValues,
  isConfigStoreConfigured,
  toStringArray,
} from "./store";

export const isBlacklistedEmail = async (email: string | string[]) => {
  if (!isConfigStoreConfigured()) {
    return false;
  }

  const { values, unavailable } = await getConfigValues(["emails"]);

  // store unreachable and nothing cached: fail open (see the failure policy in store.ts)
  if (unavailable) {
    return false;
  }

  const blacklistedEmails = toStringArray(values.emails);

  // entries are regex patterns (not literals), so they are intentionally not escaped
  const blacklistedEmailsRegex = compileListRegex({
    patterns: blacklistedEmails,
    flags: "i",
  });

  if (!blacklistedEmailsRegex) {
    return false;
  }

  if (Array.isArray(email)) {
    return email.some((e) => blacklistedEmailsRegex.test(e));
  }

  return blacklistedEmailsRegex.test(email);
};
