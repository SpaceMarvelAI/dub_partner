import { BRAND_APP_URL, BRAND_PARTNERS_URL } from "@dub/utils";
import { ApplicationEventStages } from "../types";
import { APPLICATION_ID_COOKIE_PREFIX } from "./schema";

export function getApplicationEventCookieName(programId: string) {
  return `${APPLICATION_ID_COOKIE_PREFIX}${programId}`;
}

export const STAGE_VALUE_KEY: Record<
  ApplicationEventStages,
  "visits" | "starts" | "submissions" | "approvals"
> = {
  visited: "visits",
  started: "starts",
  submitted: "submissions",
  approved: "approvals",
};

export const MARKETPLACE_REFERRAL_SOURCE = "marketplace";

export const isMarketplaceReferralSource = (
  referralSource: string | null | undefined,
) => referralSource === MARKETPLACE_REFERRAL_SOURCE;

export const getApplicationSourceLabelTooltip = (
  referralSource: string | null | undefined,
) => {
  if (!referralSource)
    return {
      label: null,
      tooltip: null,
    };
  if (isMarketplaceReferralSource(referralSource))
    return {
      label: "SpaceMarvel Marketplace",
      tooltip: `This application came from your [SpaceMarvel Program Marketplace](${BRAND_PARTNERS_URL}/marketplace) listing`,
    };
  return {
    label: "Public application form",
    tooltip: `This application came from your [public application form](${BRAND_APP_URL}/program/groups/default/branding?tab=application)`,
  };
};

export const getReferralSourceDisplayValue = (referralSource: string) => {
  if (referralSource === MARKETPLACE_REFERRAL_SOURCE)
    return "SpaceMarvel Program Marketplace";
  if (referralSource === "direct") return "Direct application";
  if (referralSource === "manual") return "Manual attribution";
  return referralSource;
};
