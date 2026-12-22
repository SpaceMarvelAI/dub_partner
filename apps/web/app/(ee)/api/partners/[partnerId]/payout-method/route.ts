import { getDefaultProgramIdOrThrow } from "@/lib/api/programs/get-default-program-id-or-throw";
import { getProgramEnrollmentOrThrow } from "@/lib/api/programs/get-program-enrollment-or-throw";
import { withWorkspace } from "@/lib/auth";
import { getPartnerBankAccount } from "@/lib/partners/get-partner-bank-account";
import { NextResponse } from "next/server";

// GET /api/partners/[partnerId]/payout-method – last 4 digits of the partner's bank account, nothing else
export const GET = withWorkspace(
  async ({ workspace, params }) => {
    const { partner } = await getProgramEnrollmentOrThrow({
      programId: getDefaultProgramIdOrThrow(workspace),
      partnerId: params.partnerId,
      include: { partner: true },
    });

    const bankAccount =
      partner.defaultPayoutMethod === "connect" && partner.stripeConnectId
        ? await getPartnerBankAccount(partner.stripeConnectId)
        : null;

    return NextResponse.json({ last4: bankAccount?.last4 ?? null });
  },
  {
    requiredPlan: ["business", "advanced", "enterprise"],
    requiredPermissions: ["payouts.write"],
  },
);
