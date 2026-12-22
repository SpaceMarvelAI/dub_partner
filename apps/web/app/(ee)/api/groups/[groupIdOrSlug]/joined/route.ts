import { getGroupOrThrow } from "@/lib/api/groups/get-group-or-throw";
import { getDefaultProgramIdOrThrow } from "@/lib/api/programs/get-default-program-id-or-throw";
import { withWorkspace } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";

// GET /api/groups/[groupIdOrSlug]/joined – { partnerId: date of its latest group change }
// Partners missing from the map never changed group, so joined with their enrollment.
export const GET = withWorkspace(
  async ({ workspace, params }) => {
    const programId = getDefaultProgramIdOrThrow(workspace);
    const group = await getGroupOrThrow({
      programId,
      groupId: params.groupIdOrSlug,
    });

    const members = await prisma.programEnrollment.findMany({
      where: { programId, groupId: group.id },
      select: { partnerId: true },
    });

    const changes = await prisma.activityLog.groupBy({
      by: ["resourceId"],
      where: {
        programId,
        resourceType: "partner",
        resourceId: { in: members.map((m) => m.partnerId) },
        action: "partner.groupChanged",
      },
      _max: { createdAt: true },
    });

    return NextResponse.json(
      Object.fromEntries(changes.map((c) => [c.resourceId, c._max.createdAt])),
    );
  },
  {
    requiredPermissions: ["groups.read"],
    requiredPlan: ["business", "advanced", "enterprise"],
  },
);
