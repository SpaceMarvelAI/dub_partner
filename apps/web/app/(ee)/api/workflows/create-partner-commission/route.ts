import { triggerAggregateDueCommissionsCronJob } from "@/lib/actions/partners/trigger-aggregate-due-commissions";
import { trackCommissionStatusUpdate } from "@/lib/api/commissions/track-commission-update-activity-log";
import { createId } from "@/lib/api/create-id";
import { PARTNER_LEVEL_FRAUD_RULES } from "@/lib/api/fraud/constants";
import { detectAndRecordFraudEvent } from "@/lib/api/fraud/detect-record-fraud-event";
import { notifyPartnerCommission } from "@/lib/api/partners/notify-partner-commission";
import { syncTotalCommissions } from "@/lib/api/partners/sync-total-commissions";
import { getProgramEnrollmentOrThrow } from "@/lib/api/programs/get-program-enrollment-or-throw";
import { executeWorkflows } from "@/lib/api/workflows/execute-workflows";
import { logger } from "@/lib/axiom/server";
import { computeCommissionEarnings } from "@/lib/partners/compute-commission-earnings";
import { constructWebhookPartner } from "@/lib/partners/constuct-webhook-partner";
import { getPlanCapabilities } from "@/lib/plan-capabilities";
import { sendPartnerPostback } from "@/lib/postback/send-partner-postback";
import { prisma } from "@/lib/prisma";
import { sendWorkspaceWebhook } from "@/lib/webhook/publish";
import {
  CommissionWebhookSchema,
  createPartnerCommissionSchema,
} from "@/lib/zod/schemas/commissions";
import { DEFAULT_PARTNER_GROUP } from "@/lib/zod/schemas/groups";
import { currencyFormatter, log, pick, toCentsNumber } from "@dub/utils";
import {
  Commission,
  CommissionStatus,
  FraudEventStatus,
  Link,
  Partner,
  PartnerGroup,
  Prisma,
  ProgramEnrollment,
  Reward,
} from "@prisma/client";
import { WorkflowRetryAfterError } from "@upstash/workflow";
import { serve } from "@upstash/workflow/nextjs";
import * as z from "zod/v4";
import { logAndReturn } from "../../cron/utils";

type Input = z.infer<typeof createPartnerCommissionSchema>;

type ProgramEnrollmentWithReward = ProgramEnrollment & {
  links: Link[];
  partner: Partner;
  partnerGroup: PartnerGroup | null;
  clickReward?: Reward | null;
  leadReward?: Reward | null;
  saleReward?: Reward | null;
};

type StepFunctionInput = Input & {
  programEnrollment: ProgramEnrollmentWithReward;
  isFirstCommission?: boolean;
};

type StepCreateCommissionOutput = {
  commission: Pick<Commission, "id"> | null;
  outputLog: string;
  isFirstCommission?: boolean;
};

const commissionInclude: Prisma.CommissionInclude = {
  customer: true,
  link: {
    select: {
      id: true,
      shortLink: true,
      domain: true,
      key: true,
    },
  },
};

// POST /api/workflows/create-partner-commission
export const { POST } = serve<Input>(
  async (context) => {
    const input = context.requestPayload;
    const { event, partnerId, programId, bountySubmissionId } = input;

    const programEnrollment = await getProgramEnrollmentOrThrow({
      partnerId,
      programId,
      include: {
        links: true,
        partner: true,
        partnerGroup: true,
        ...(event === "lead" && { leadReward: true }),
        ...(event === "sale" && { saleReward: true }),
      },
    });

    // Step 1: Create commission
    const { commission, isFirstCommission } = await context.run(
      "create-commission",
      async () => {
        return await stepCreateCommission({
          ...input,
          programEnrollment,
        });
      },
    );

    // Step 2: Run side effects
    await context.run("run-side-effects", async () => {
      return await stepRunSideEffects({
        ...input,
        programEnrollment,
        commission,
        isFirstCommission,
      });
    });

    // Step 3 (optional): Link the created commission to the bounty submission
    if (commission && bountySubmissionId) {
      await context.run("set-bounty-commission", async () => {
        const { count } = await prisma.bountySubmission.updateMany({
          where: {
            id: bountySubmissionId,
            status: "approved",
            commissionId: null,
          },
          data: {
            commissionId: commission.id,
          },
        });

        if (count) {
          return logAndReturn({
            outputLog: `Linked commission ${commission.id} to bounty submission ${bountySubmissionId}`,
          });
        } else {
          return logAndReturn({
            outputLog: `Bounty submission ${bountySubmissionId} not found or already linked to a commission, skipping...`,
          });
        }
      });
    }
  },
  {
    initialPayloadParser: (requestPayload) => {
      return createPartnerCommissionSchema.parse(JSON.parse(requestPayload));
    },
    failureFunction: async ({
      context,
      failStatus,
      failResponse,
      failHeaders,
    }) => {
      logger.error("workflow.failed", {
        service: "qstash",
        event: "workflow.failed",
        workflowType: "create-partner-commission",
        workflowRunId: context.workflowRunId,
        failStatus,
        failResponse,
        failHeaders,
      });

      await logger.flush();
    },
  },
);

async function stepCreateCommission(
  input: StepFunctionInput,
): Promise<StepCreateCommissionOutput> {
  let {
    event,
    partnerId,
    programId,
    linkId,
    customerId,
    eventId,
    invoiceId,
    rewardId,
    amount,
    quantity,
    currency,
    description,
    createdAt,
    status,
    userId,
    metadata,
    programEnrollment,
  } = input;

  const result = await computeCommissionEarnings(input);

  if ("skipReason" in result) {
    return logAndReturn({
      commission: null,
      outputLog: result.skipReason!,
    });
  }

  const { earnings, reward, firstCommission } = result;
  ({ amount, description } = result);

  // Custom reward jobs are queued from a snapshot of eligible enrollments.
  // Re-check at write time so we don't pay a partner who was banned, deactivated,
  // or moved off this reward before the workflow ran.
  // Only jobs that pass rewardId (create-custom-commission) should be gated —
  // manual commissions and bounty payouts also use event "custom" but have no rewardId.
  const isCustomRewardCommission = event === "custom" && Boolean(rewardId);
  const stillOnCustomReward = programEnrollment.customRewardId === rewardId;

  if (
    isCustomRewardCommission &&
    (programEnrollment.status !== "approved" || !stillOnCustomReward)
  ) {
    return logAndReturn({
      commission: null,
      outputLog: `Partner ${partnerId} is no longer eligible for custom reward ${rewardId} (status: ${programEnrollment.status}), skipping commission creation...`,
    });
  }

  try {
    const commission = await prisma.commission.create({
      data: {
        id: createId({ prefix: "cm_" }),
        programId,
        partnerId,
        rewardId: reward?.id ?? rewardId,
        customerId,
        linkId,
        eventId: eventId || null, // empty string should convert to null
        invoiceId: invoiceId || null, // empty string should convert to null
        userId,
        quantity,
        amount,
        type: event,
        currency,
        earnings,
        status,
        description,
        createdAt,
        metadata: metadata ?? Prisma.DbNull,
      },
    });

    const isFirstCommission =
      event !== "custom" ? firstCommission === null : undefined;

    return logAndReturn({
      commission,
      isFirstCommission,
      outputLog: `Created a ${event} commission ${commission.id} (${currencyFormatter(commission.earnings, { currency: commission.currency })}) for ${partnerId}`,
    });
  } catch (error) {
    const outputLog = `Error creating commission - ${error.message}`;

    // only log to Slack if the error is not a unique constraint violation
    if (error.code !== "P2002") {
      await log({
        message: outputLog,
        type: "errors",
        mention: true,
      });

      // Retry after 5 seconds
      throw new WorkflowRetryAfterError(error.message, "5s");
    }

    return logAndReturn({
      commission: null,
      outputLog,
    });
  }
}

async function stepRunSideEffects(
  input: StepFunctionInput & {
    commission: Pick<Commission, "id"> | null;
  },
) {
  const {
    commission: _commission,
    programEnrollment,
    isFirstCommission,
    programId,
    partnerId,
    linkId,
    eventId,
    skipWorkflow,
    clickEvent,
    isFirstConversion,
    status,
    triggerAggregateDueCommissions,
  } = input;

  if (!_commission) {
    return logAndReturn({
      outputLog: "Commission was not created. Skipping side effects...",
    });
  }

  let commission = await prisma.commission.findUniqueOrThrow({
    where: {
      id: _commission.id,
    },
    include: commissionInclude,
  });

  const program = await prisma.program.findUniqueOrThrow({
    where: {
      id: programId,
    },
    select: {
      id: true,
      name: true,
      slug: true,
      logo: true,
      supportEmail: true,
      workspace: {
        select: {
          id: true,
          slug: true,
          name: true,
          webhookEnabled: true,
          plan: true,
        },
      },
      // if no partner group is found, need to fetch default group to fallback to
      ...(!programEnrollment.partnerGroup && {
        groups: {
          select: {
            holdingPeriodDays: true,
          },
          where: {
            slug: DEFAULT_PARTNER_GROUP.slug,
          },
        },
      }),
    },
  });

  const { workspace } = program;
  const isClawback = commission.earnings < 0;
  const shouldRunRiskMonitoring = commission.customer && eventId && clickEvent;
  let riskRulesTriggered = false;

  if (shouldRunRiskMonitoring) {
    const triggeredRules = await detectAndRecordFraudEvent({
      program: { id: programId },
      partner: pick(programEnrollment.partner, ["id", "email", "name"]),
      programEnrollment: pick(programEnrollment, [
        "status",
        "riskMonitoringDisabledAt",
      ]),
      customer: {
        ...pick(commission.customer!, ["id", "email", "name"]),
        // only pass along isFirstConversion if it's a boolean
        ...(typeof isFirstConversion === "boolean" && { isFirstConversion }),
      },
      link: { id: linkId },
      click: pick(clickEvent, ["url", "referer"]),
      event: { id: eventId },
    });

    riskRulesTriggered = triggeredRules.length > 0;
  }

  const { canManageFraudEvents } = getPlanCapabilities(program.workspace.plan);

  // 1. Partner-level: any pending partner-scope fraud group -> hold (all commission types for this partner).
  // 2. Conversion-event: run fraud detection before create; if rules trigger -> hold (customer-scoped).
  if (canManageFraudEvents) {
    let shouldHoldCommission = false;

    if (riskRulesTriggered) {
      shouldHoldCommission = true;
    } else {
      const hasPendingRiskGroups = await prisma.fraudEventGroup.findFirst({
        where: {
          programId,
          partnerId,
          status: FraudEventStatus.pending,
          type: {
            in: PARTNER_LEVEL_FRAUD_RULES,
          },
        },
        select: {
          id: true,
        },
      });

      shouldHoldCommission = hasPendingRiskGroups !== null;
    }

    // An explicit `status` input (e.g. imports) wins; clawbacks (earnings <= 0) are never held.
    if (
      shouldHoldCommission &&
      !status &&
      commission.earnings > 0 &&
      commission.status === CommissionStatus.pending
    ) {
      const commissionBeforeHold = pick(commission, [
        "id",
        "amount",
        "earnings",
        "status",
      ]);

      try {
        commission = await prisma.commission.update({
          where: {
            id: commission.id,
            status: CommissionStatus.pending,
          },
          data: {
            status: CommissionStatus.hold,
          },
          include: commissionInclude,
        });

        await trackCommissionStatusUpdate({
          workspaceId: workspace.id,
          programId,
          commissions: [commissionBeforeHold],
          newStatus: CommissionStatus.hold,
        });
      } catch (error) {
        // The update only matches pending commissions; if it fails (e.g. concurrent status change),
        // re-fetch so side effects use the current status from the database.

        commission = await prisma.commission.findUniqueOrThrow({
          where: {
            id: commission.id,
          },
          include: commissionInclude,
        });
      }
    }
  }

  const isOnHold = commission.status === CommissionStatus.hold;
  const shouldTriggerWorkflow = !isClawback && !skipWorkflow && !isOnHold;

  const webhookPartner = constructWebhookPartner(programEnrollment, {
    totalCommissions:
      toCentsNumber(programEnrollment.totalCommissions) + commission.earnings,
  });

  const results = await Promise.allSettled([
    sendWorkspaceWebhook({
      workspace,
      trigger: "commission.created",
      data: CommissionWebhookSchema.parse({
        ...commission,
        partner: webhookPartner,
      }),
    }),

    sendPartnerPostback({
      partnerId,
      event: "commission.created",
      data: commission,
    }),

    !isOnHold &&
      syncTotalCommissions({
        partnerId,
        programId,
      }),

    !isClawback &&
      notifyPartnerCommission({
        program,
        // fallback to default group if no partner group is found
        group: programEnrollment.partnerGroup ?? program.groups[0],
        workspace,
        commission,
        isFirstCommission,
      }),

    // Execute Dub workflows
    shouldTriggerWorkflow &&
      executeWorkflows({
        event: "commissionRecorded",
        identity: {
          workspaceId: workspace.id,
          programId,
          partnerId,
        },
        metrics: {
          current: {
            commissions: commission.earnings,
          },
        },
      }),

    // Aggregate due commissions immediately for manual commission
    triggerAggregateDueCommissions &&
      triggerAggregateDueCommissionsCronJob(programId),
  ]);

  return [
    "sendWorkspaceWebhook",
    "sendPartnerPostback",
    "syncTotalCommissions",
    "notifyPartnerCommission",
    "executeWorkflows",
    "triggerAggregateDueCommissions",
  ].map((step, index) => ({
    step,
    result: results[index],
  }));
}
