import { readConfigValue, toStringArray, writeConfigValue } from "./store";

/**
 * Appends a value to one of the config lists.
 *
 * Writes to Upstash Redis (the store this self-hosted deployment uses) and, when
 * Vercel Edge Config is still configured, to Edge Config as well, so the function
 * behaves identically on a Vercel deployment.
 *
 * Readers pick the change up within the in-process cache TTL (60s, see store.ts).
 */
export const updateConfig = async ({
  key,
  value,
}: {
  key:
    | "domains"
    | "whitelistedDomains"
    | "terms"
    | "referrers"
    | "keys"
    | "whitelist"
    | "emails"
    | "emailDomainTerms"
    | "reserved"
    | "reservedUsernames"
    | "partnersPortal";
  value: string;
}) => {
  if (!value) {
    return;
  }

  // read through to the store (not the cache) so we never union onto a stale list
  const existingData = toStringArray(await readConfigValue(key));
  const newData = Array.from(new Set([...existingData, value]));

  await writeConfigValue(key, newData);

  if (!process.env.EDGE_CONFIG_ID) {
    return;
  }

  return await fetch(
    `https://api.vercel.com/v1/edge-config/${process.env.EDGE_CONFIG_ID}/items?teamId=${process.env.TEAM_ID_VERCEL}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${process.env.VERCEL_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        items: [
          {
            operation: "update",
            key: key,
            value: newData,
          },
        ],
      }),
    },
  );
};
