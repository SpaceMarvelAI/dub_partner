import { PartnerBetaFeatures } from "../types";
import { getConfigValues, isConfigStoreConfigured } from "./store";

type PartnerBetaFeaturesRecord = Partial<Record<PartnerBetaFeatures, string[]>>;

export const getPartnerFeatureFlags = async (partnerId: string) => {
  const partnerFeatures: Record<PartnerBetaFeatures, boolean> = {
    postbacks: false,
  };

  const allFeaturesOn = () =>
    Object.fromEntries(
      Object.entries(partnerFeatures).map(([key, _v]) => [key, true]),
    );

  // No store at all (local dev): keep the previous "everything is on" behaviour
  if (!isConfigStoreConfigured()) {
    return allFeaturesOn();
  }

  const { values, unavailable } = await getConfigValues([
    "partnerBetaFeatures",
  ]);

  // Flags fail CLOSED when the store is unreachable — see get-feature-flags.ts
  if (unavailable) {
    return partnerFeatures;
  }

  const betaFeatures = values.partnerBetaFeatures as
    | PartnerBetaFeaturesRecord
    | undefined;

  // The store is reachable but was never seeded with partner flags — treat it the
  // same as "no store configured" so self-hosted/dev installs get the beta features
  if (betaFeatures === undefined || betaFeatures === null) {
    return allFeaturesOn();
  }

  // It should be in the format of
  // { featureA: ["pn_1", "pn_2"], featureB: ["pn_1"] }
  for (const [featureFlag, partnerIds] of Object.entries(betaFeatures)) {
    if (partnerIds?.includes(partnerId)) {
      partnerFeatures[featureFlag] = true;
    }
  }

  return partnerFeatures;
};
