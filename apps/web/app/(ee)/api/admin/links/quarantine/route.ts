import { quarantineLink, reinstateLink } from "@/lib/api/links/quarantine";
import { withAdmin } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { domainKeySchema } from "@/lib/zod/schemas/links";
import { NextResponse } from "next/server";
import * as z from "zod/v4";

const bodySchema = domainKeySchema.extend({
  action: z.enum(["quarantine", "reinstate"]),
});

// POST /api/admin/links/quarantine – support appeal path (DP-4.3)
export const POST = withAdmin(
  async ({ req }) => {
    const { domain, key, action } = bodySchema.parse(await req.json());

    const link = await prisma.link.findUnique({
      where: { domain_key: { domain, key } },
    });

    if (!link) {
      return NextResponse.json({ error: "Link not found" }, { status: 404 });
    }

    if (action === "reinstate") {
      await reinstateLink(link);
    } else {
      await quarantineLink(link, ["MANUAL"]);
    }

    return NextResponse.json({ success: true });
  },
  {
    requiredRoles: ["owner"],
  },
);
