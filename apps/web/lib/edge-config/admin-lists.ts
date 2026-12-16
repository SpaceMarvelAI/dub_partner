import { readConfigValue, toStringArray, writeConfigValue } from "./store";

// the array lists staff may edit at runtime (feature-flag objects are excluded)
export const EDITABLE_LIST_KEYS = [
  "domains",
  "whitelistedDomains",
  "terms",
  "keys",
  "emails",
  "emailDomainTerms",
  "customDomainTerms",
  "reservedUsernames",
  "referrers",
] as const;

export type EditableListKey = (typeof EDITABLE_LIST_KEYS)[number];

export const getList = async (key: EditableListKey) =>
  toStringArray(await readConfigValue(key));

export const addToList = async (key: EditableListKey, value: string) => {
  const next = Array.from(new Set([...(await getList(key)), value]));
  await writeConfigValue(key, next);
  return next;
};

export const removeFromList = async (key: EditableListKey, value: string) => {
  const next = (await getList(key)).filter((item) => item !== value);
  await writeConfigValue(key, next);
  return next;
};
