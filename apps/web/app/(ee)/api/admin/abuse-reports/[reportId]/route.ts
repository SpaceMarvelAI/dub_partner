import { linkCache } from "@/lib/api/links/cache";
import { disableWorkspaceLinks } from "@/lib/api/workspaces/disable-workspace-links";
import { withAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { z } from "zod";

const schema = z.object({
  action: z.enum(["disable_link", "dismiss"]),
  disableWorkspace: z.boolean().optional(),
  reason: z.string().trim().min(1).max(2000),
});

// POST /api/admin/abuse-reports/[reportId] – resolve a report
export const POST = withAdmin(
  async ({ req, params, session }) => {
    const { action, disableWorkspace, reason } = schema.parse(
      await req.json(),
    );

    const report = await prisma.abuseReport.findUnique({
      where: { id: params.reportId },
    });
    if (!report) {
      return new Response("Report not found", { status: 404 });
    }

    if (action === "disable_link") {
      if (!report.linkId) {
        return new Response("Report is not matched to a Dub link", {
          status: 400,
        });
      }
      const link = await prisma.link.update({
        where: { id: report.linkId },
        data: { disabledAt: new Date() },
      });
      await linkCache.expireMany([link]);
      await prisma.takedownAuditLog.create({
        data: {
          actorId: session.user.id,
          action: "disable_link",
          targetId: link.id,
          reportId: report.id,
          reason,
        },
      });

      if (disableWorkspace && link.projectId) {
        await disableWorkspaceLinks(link.projectId);
        await prisma.project.update({
          where: { id: link.projectId },
          data: { disabledAt: new Date() },
        });
        await prisma.takedownAuditLog.create({
          data: {
            actorId: session.user.id,
            action: "disable_workspace",
            targetId: link.projectId,
            reportId: report.id,
            reason,
          },
        });
      }
    } else {
      await prisma.takedownAuditLog.create({
        data: {
          actorId: session.user.id,
          action: "dismiss_report",
          targetId: report.id,
          reportId: report.id,
          reason,
        },
      });
    }

    await prisma.abuseReport.update({
      where: { id: report.id },
      data: {
        status: action === "dismiss" ? "dismissed" : "actioned",
        resolvedBy: session.user.id,
        resolvedAt: new Date(),
      },
    });

    return NextResponse.json({ success: true });
  },
  { requiredRoles: ["owner"] },
);
