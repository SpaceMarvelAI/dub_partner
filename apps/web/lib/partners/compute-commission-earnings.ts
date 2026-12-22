import { getRewardSpendLimitWindow } from "@/lib/api/rewards/reward-spend-limit-window";
import { calculateSaleEarnings } from "@/lib/api/sales/calculate-sale-earnings";
import {
  determinePartnerRewards,
  getRewardMaxDurationForContext,
} from "@/lib/partners/determine-partner-reward";
import { getRewardAmount } from "@/lib/partners/get-reward-amount";
import { prisma } from "@/lib/prisma";
import { RewardProps } from "@/lib/types";
import { createPartnerCommissionSchema } from "@/lib/zod/schemas/commissions";
import { COMMISSION_ELIGIBLE_ENROLLMENT_STATUSES } from "@/lib/zod/schemas/partners";
import { buildCommissionDescription } from "@/ui/partners/program-reward-spend-limit";
import { currencyFormatter } from "@dub/utils";
import {
  Commission,
  Link,
  Partner,
  ProgramEnrollment,
  Reward,
} from "@prisma/client";
import { differenceInMonths } from "date-fns";
import * as z from "zod/v4";

export type ProgramEnrollmentForEarnings = ProgramEnrollment & {
  links: Link[];
  partner: Partner;
  clickReward?: Reward | null;
  leadReward?: Reward | null;
  saleReward?: Reward | null;
};

// What a commission will earn, or why none will be created. Read-only: used by
// the create-partner-commission workflow and by the manual commission preview.
export async function computeCommissionEarnings(
  input: z.infer<typeof createPartnerCommissionSchema> & {
    programEnrollment: ProgramEnrollmentForEarnings;
  },
) {
  let {
    event,
    partnerId,
    programId,
    customerId,
    amount,
    quantity,
    description,
    createdAt,
    context,
    programEnrollment,
  } = input;

  if (typeof amount !== "number") {
    amount = 0;
  }

  // Skip invalid reward events (should never happen, but just in case)
  if (event === "click" || event === "referral") {
    return {
      skipReason: `"${event}" commissions are not created via this workflow. Skipping commission creation...`,
    };
  }

  // for lead / sale rewards, we need to check if the partner is eligible for commissions
  if (
    ["lead", "sale"].includes(event) &&
    !COMMISSION_ELIGIBLE_ENROLLMENT_STATUSES.includes(programEnrollment.status)
  ) {
    return {
      skipReason: `Partner ${partnerId} is not eligible for commissions (status: ${programEnrollment.status}) in program ${programId}, skipping ${event} commission creation...`,
    };
  }

  let earnings = 0;
  let reward: RewardProps | null = null;
  let firstCommission: Pick<
    Commission,
    "rewardId" | "status" | "createdAt"
  > | null = null;

  if (event === "custom") {
    earnings = amount;
    amount = 0;
  } else {
    if (customerId) {
      firstCommission = await prisma.commission.findFirst({
        where: {
          partnerId,
          customerId,
          type: event,
        },
        orderBy: {
          createdAt: "asc",
        },
        select: {
          rewardId: true,
          status: true,
          createdAt: true,
        },
      });

      const subscriptionStartDate =
        event === "sale" ? firstCommission?.createdAt ?? new Date() : undefined;

      const subscriptionDurationMonths = subscriptionStartDate
        ? differenceInMonths(
            createdAt ?? new Date(), // account for custom commission creation date
            subscriptionStartDate,
          )
        : 0;

      context = {
        ...context,
        customer: {
          ...context?.customer,
          subscriptionStartDate,
          subscriptionDurationMonths,
        },
        ...(event === "sale" && {
          sale: {
            ...context?.sale,
            type: firstCommission ? "recurring" : "new",
          },
        }),
      };
    }

    const rewards = determinePartnerRewards({
      event,
      programEnrollment,
      context,
      amount,
      quantity,
    });

    if (rewards.length > 0) {
      reward = rewards[0].reward;
    }

    // if there is no reward, skip commission creation
    if (!reward) {
      return {
        skipReason: `Partner ${partnerId} has no reward for ${event} event, skipping commission creation...`,
      };
    }

    // for lead and sale events, we need to check if this partner-customer combination was recorded already (for deduplication)
    // for sale rewards specifically, we also need to check:
    // 1. if the partner has reached the max duration for the reward (if applicable)
    // 2. if the previous commission were marked as fraud or canceled
    if (firstCommission) {
      // if first commission is fraud or canceled, skip commission creation
      if (["fraud", "canceled"].includes(firstCommission.status)) {
        return {
          skipReason: `Partner ${partnerId} has a first commission that is ${firstCommission.status}, skipping commission creation...`,
        };
      }

      // for lead events, we need to check if the partner has already been issued a lead reward for this customer
      if (event === "lead") {
        return {
          skipReason: `Partner ${partnerId} has already been issued a lead reward for this customer ${customerId}, skipping commission creation...`,
        };

        // for sale rewards, we need to check if partner's reward was updated and different from the first commission's reward
        // we need to make sure it wasn't changed from one-time to recurring so we don't create a new commission
      } else {
        if (
          firstCommission.rewardId &&
          firstCommission.rewardId !== reward.id
        ) {
          const originalReward = await prisma.reward.findUnique({
            where: {
              id: firstCommission.rewardId,
            },
            select: {
              id: true,
              maxDuration: true,
              modifiers: true,
            },
          });

          const originalMaxDuration = originalReward
            ? getRewardMaxDurationForContext({
                reward: originalReward,
                context,
              })
            : null;

          if (
            typeof originalMaxDuration === "number" &&
            originalMaxDuration === 0
          ) {
            return {
              skipReason: `Partner ${partnerId} is only eligible for first-sale commissions based on the original reward ${originalReward?.id}, skipping commission creation...`,
            };
          }
        }

        // for sale rewards with a max duration, we need to check if the first commission is within the max duration
        // if it's beyond the max duration, we should not create a new commission
        if (typeof reward?.maxDuration === "number") {
          // One-time sale reward (maxDuration === 0)
          if (reward.maxDuration === 0) {
            return {
              skipReason: `Partner ${partnerId} is only eligible for first-sale commissions, skipping commission creation...`,
            };
          }

          // Recurring sale reward (maxDuration > 0)
          else {
            const subscriptionDurationMonths = differenceInMonths(
              createdAt ?? new Date(), // account for custom commission creation date
              firstCommission.createdAt,
            );

            if (subscriptionDurationMonths >= reward.maxDuration) {
              return {
                skipReason: `Partner ${partnerId} has reached max duration for ${event} event (subscription duration: ${subscriptionDurationMonths} months, max duration: ${reward.maxDuration} months), skipping commission creation...`,
              };
            }
          }
        }
      }
    }

    // for lead events, we just multiply the reward amount by the quantity
    if (event === "lead") {
      earnings = getRewardAmount(reward) * quantity;
    }
    // for sale events, we need to calculate the earnings based on the sale amount
    else {
      earnings = rewards.reduce(
        (acc, { reward, sale }) =>
          acc +
          calculateSaleEarnings({
            reward,
            sale,
          }),
        0,
      );
    }
  }

  // skip commission creation if the earnings is zero
  if (earnings === 0) {
    return {
      skipReason: `Partner ${partnerId} has zero earnings for ${event} event, skipping commission creation...`,
    };
  }

  if (
    customerId &&
    event !== "custom" &&
    reward &&
    reward.spendLimitAmount &&
    reward.spendLimitInterval
  ) {
    const cappedEarnings = await clampEarningsToSpendLimit({
      reward,
      earnings,
      programId,
      partnerId,
      customerId,
      referenceDate: createdAt ?? new Date(),
    });

    // If spend limit clamped earnings to 0, skip commission creation
    if (cappedEarnings === 0) {
      return {
        skipReason: `Partner ${partnerId} has reached spend limit (${currencyFormatter(reward.spendLimitAmount)} ${reward.spendLimitInterval === "allTime" ? "" : `per ${reward.spendLimitInterval}`}) for ${event} event, skipping commission creation...`,
      };
    }

    if (!description) {
      description = buildCommissionDescription({
        earnings,
        cappedEarnings,
        reward,
      });
    }

    earnings = cappedEarnings;
  }

  return { earnings, amount, reward, firstCommission, description };
}

// Reward cap scope:
// - Sales: partner and customer level
// - Clicks & Leads: partner level only
async function clampEarningsToSpendLimit({
  reward,
  earnings,
  programId,
  partnerId,
  customerId,
  referenceDate,
}: {
  reward: Pick<
    RewardProps,
    "event" | "spendLimitAmount" | "spendLimitInterval"
  >;
  earnings: number;
  programId: string;
  partnerId: string;
  customerId: string;
  referenceDate: Date; // When creating a manual commission, the reference date is the createdAt date
}) {
  if (
    earnings === 0 ||
    !reward.spendLimitAmount ||
    !reward.spendLimitInterval
  ) {
    return earnings;
  }

  const { startDate, endDate } = getRewardSpendLimitWindow({
    spendLimitInterval: reward.spendLimitInterval,
    referenceDate,
  });

  // Find the commission earnings for the partner and customer (if applicable) for the spend limit window
  const {
    _sum: { earnings: totalEarnings },
  } = await prisma.commission.aggregate({
    where: {
      programId,
      partnerId,
      ...(reward.event === "sale" ? { customerId } : {}),
      type: reward.event,
      status: {
        in: ["pending", "processed", "paid", "hold"],
      },
      // only need to filter if not all-time spend limit (no startDate or endDate)
      ...(startDate && endDate
        ? {
            createdAt: {
              gte: startDate,
              lte: endDate,
            },
          }
        : {}),
    },
    _sum: {
      earnings: true,
    },
  });

  return Math.max(
    0,
    Math.min(earnings, reward.spendLimitAmount - (totalEarnings ?? 0)),
  );
}
