import { DubApiError } from "@/lib/api/errors";
import { getDefaultProgramIdOrThrow } from "@/lib/api/programs/get-default-program-id-or-throw";
import { getProgramEnrollmentOrThrow } from "@/lib/api/programs/get-program-enrollment-or-throw";
import { parseRequestBody } from "@/lib/api/utils";
import { withWorkspace } from "@/lib/auth";
import { computeCommissionEarnings } from "@/lib/partners/compute-commission-earnings";
import { prisma } from "@/lib/prisma";
import { createPartnerCommissionSchema } from "@/lib/zod/schemas/commissions";
import { NextResponse } from "next/server";
import * as z from "zod/v4";

const schema = z.object({
  type: z.enum(["sale", "lead"]),
  partnerId: z.string(),
  customerId: z.string(),
  amount: z.number().int().min(0).default(0), // sale amount in cents
  date: z.coerce.date().nullish(),
});

// POST /api/commissions/preview – what a manual commission would earn. Read-only.
export const POST = withWorkspace(
  async ({ workspace, req }) => {
    const programId = getDefaultProgramIdOrThrow(workspace);
    const { type, partnerId, customerId, amount, date } = schema.parse(
      await parseRequestBody(req),
    );

    const [programEnrollment, customer] = await Promise.all([
      getProgramEnrollmentOrThrow({
        programId,
        partnerId,
        include: {
          links: true,
          partner: true,
          ...(type === "lead" && { leadReward: true }),
          ...(type === "sale" && { saleReward: true }),
        },
      }),
      prisma.customer.findUnique({
        where: { id: customerId },
        select: { projectId: true, country: true, createdAt: true },
      }),
    ]);

    if (!customer || customer.projectId !== workspace.id) {
      throw new DubApiError({
        code: "not_found",
        message: "Customer not found.",
      });
    }

    // same payload createManualCommissions queues, parsed the way the workflow parses it
    const input = createPartnerCommissionSchema.parse(
      JSON.parse(
        JSON.stringify({
          event: type,
          programId,
          partnerId,
          customerId,
          quantity: 1,
          createdAt: date ?? new Date(),
          ...(type === "sale" && { amount, currency: "usd" }),
          context: {
            customer: {
              country: customer.country,
              ...(type === "sale" && { signupDate: customer.createdAt }),
            },
            ...(type === "sale" && { sale: { amount } }),
          },
        }),
      ),
    );

    const result = await computeCommissionEarnings({
      ...input,
      programEnrollment,
    });

    return NextResponse.json(
      "skipReason" in result
        ? {
            earnings: 0,
            reason: result.skipReason!.replace(/,? skipping.*$/, "."),
          }
        : { earnings: result.earnings },
    );
  },
  {
    requiredPlan: ["business", "advanced", "enterprise"],
    requiredRoles: ["owner", "member"],
  },
);
