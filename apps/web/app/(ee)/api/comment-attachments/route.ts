import { DubApiError } from "@/lib/api/errors";
import { getDefaultProgramIdOrThrow } from "@/lib/api/programs/get-default-program-id-or-throw";
import { withWorkspace } from "@/lib/auth";
import { storage } from "@/lib/storage";
import { NextResponse } from "next/server";

// GET /api/comment-attachments?key= – open a file attached to a partner comment
export const GET = withWorkspace(
  async ({ workspace, searchParams }) => {
    const programId = getDefaultProgramIdOrThrow(workspace);
    const parts = (searchParams.key ?? "").split("/");

    // comments/{programId}/{random}/{file}, only from this workspace's program
    if (
      parts.length !== 4 ||
      parts[0] !== "comments" ||
      parts[1] !== programId ||
      parts.slice(2).some((p) => !/^[\w.-]+$/.test(p) || /^\.+$/.test(p))
    ) {
      throw new DubApiError({ code: "not_found", message: "File not found." });
    }

    return NextResponse.redirect(
      await storage.getSignedDownloadUrl({ key: parts.join("/") }),
    );
  },
  {
    requiredPlan: ["business", "advanced", "enterprise"],
  },
);
