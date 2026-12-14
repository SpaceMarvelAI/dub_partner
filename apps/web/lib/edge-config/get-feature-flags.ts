import { prefixWorkspaceId } from "../api/workspaces/workspace-id";
import { BetaFeatures } from "../types";
import { getConfigValues, isConfigStoreConfigured } from "./store";

type BetaFeaturesRecord = Record<BetaFeatures, string[]>;

export const getFeatureFlags = async ({
  workspaceId,
  workspaceSlug,
}: {
  workspaceId?: string;
  workspaceSlug?: string;
}): Promise<Record<BetaFeatures, boolean>> => {
  if (workspaceId) {
    workspaceId = prefixWorkspaceId(workspaceId);
  }

  const workspaceFeatures: Record<BetaFeatures, boolean> = {
    analyticsSettingsSiteVisitTracking: false,
    noProrationUpgrade: false,
  };

  const allFeaturesOn = () =>
    Object.fromEntries(
      Object.entries(workspaceFeatures).map(([key, _v]) => [key, true]),
    ) as Record<BetaFeatures, boolean>;

  // no store at all (local dev): keep the previous "everything is on" behaviour
  if (!isConfigStoreConfigured()) {
    return allFeaturesOn();
  }

  if (!workspaceId && !workspaceSlug) {
    return workspaceFeatures;
  }

  const { values, unavailable } = await getConfigValues(["betaFeatures"]);

  // Unlike the blocklists, feature flags fail CLOSED: if the store is unreachable
  // we return the defaults (all off) rather than turning every beta feature on for
  // every workspace. Nothing breaks when a beta feature is off; plenty could break
  // if one switched itself on globally during an outage.
  if (unavailable) {
    return workspaceFeatures;
  }

  const betaFeatures = values.betaFeatures as BetaFeaturesRecord | undefined;

  // the store is reachable but was never seeded with flags — treat it the same as
  // "no store configured" so self-hosted/dev installs get the beta features
  if (betaFeatures === undefined || betaFeatures === null) {
    return allFeaturesOn();
  }

  for (const [featureFlag, workspaceIdsOrSlugs] of Object.entries(
    betaFeatures,
  )) {
    if (!Array.isArray(workspaceIdsOrSlugs)) {
      continue;
    }

    if (
      (workspaceId && workspaceIdsOrSlugs.includes(workspaceId)) ||
      (workspaceSlug && workspaceIdsOrSlugs.includes(workspaceSlug))
    ) {
      workspaceFeatures[featureFlag] = true;
    }
  }

  return workspaceFeatures;
};
