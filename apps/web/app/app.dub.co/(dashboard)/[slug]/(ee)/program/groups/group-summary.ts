import { constructDiscountAmount } from "@/lib/api/sales/construct-discount-amount";
import { constructRewardAmount } from "@/lib/api/sales/construct-reward-amount";
import { GroupProps } from "@/lib/types";

// "30% recurring", "$200 per sale"
export function saleRewardSummary(reward: GroupProps["saleReward"]) {
  if (!reward) return null;
  const amount = constructRewardAmount(reward);
  if (reward.maxDuration === 0) return `${amount} first sale`;
  return `${amount} ${reward.type === "percentage" ? "recurring" : "per sale"}`;
}

export function rewardsSummary(group: GroupProps) {
  return [
    saleRewardSummary(group.saleReward),
    group.leadReward && `${constructRewardAmount(group.leadReward)} per lead`,
    group.clickReward &&
      `${constructRewardAmount(group.clickReward)} per click`,
  ]
    .filter(Boolean)
    .join(" · ");
}

// "20% off first year", "10% off"
export function discountSummary(discount: GroupProps["discount"]) {
  if (!discount) return null;
  const { maxDuration } = discount;
  const duration =
    maxDuration === 0
      ? " first purchase"
      : maxDuration === 1
        ? " first month"
        : maxDuration === 12
          ? " first year"
          : maxDuration
            ? ` for ${maxDuration} months`
            : "";
  return `${constructDiscountAmount(discount)} off${duration}`;
}
