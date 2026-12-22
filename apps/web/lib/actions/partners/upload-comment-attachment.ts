"use server";

import { getDefaultProgramIdOrThrow } from "@/lib/api/programs/get-default-program-id-or-throw";
import {
  MAX_ATTACHMENT_NAME_LENGTH,
  MAX_ATTACHMENT_SIZE_BYTES,
  PROGRAM_ALLOWED_ATTACHMENT_TYPES,
} from "@/lib/messages/constants";
import { storage } from "@/lib/storage";
import { ratelimit } from "@/lib/upstash";
import { RATELIMIT_POLICIES } from "@/lib/upstash/ratelimit-policies";
import { nanoid } from "@dub/utils";
import * as z from "zod/v4";
import { authActionClient } from "../safe-action";
import { throwIfNoPermission } from "../throw-if-no-permission";

const schema = z.object({
  workspaceId: z.string(),
  fileName: z.string().trim().min(1).max(MAX_ATTACHMENT_NAME_LENGTH),
  contentType: z.enum(PROGRAM_ALLOWED_ATTACHMENT_TYPES),
  contentLength: z.number().int().positive().max(MAX_ATTACHMENT_SIZE_BYTES),
});

// Signed upload URL for a file attached to a team-only partner comment
export const uploadCommentAttachmentAction = authActionClient
  .inputSchema(schema)
  .action(async ({ ctx, parsedInput }) => {
    const { workspace, user } = ctx;
    const { fileName, contentType, contentLength } = parsedInput;

    throwIfNoPermission({
      role: workspace.role,
      requiredPermissions: ["messages.write"],
    });

    const programId = getDefaultProgramIdOrThrow(workspace);

    const { attempts, window, keyPrefix } =
      RATELIMIT_POLICIES.messageAttachmentUpload;
    const { success } = await ratelimit(attempts, window).limit(
      `${keyPrefix}:${user.id}`,
    );

    if (!success) {
      throw new Error("Too many file uploads. Please try again later.");
    }

    // only characters that are safe in a URL and a markdown link
    const name = fileName.replace(/[^\w.-]+/g, "_").slice(-100);
    const storageKey = `comments/${programId}/${nanoid(10)}/${name}`;

    const signedUrl = await storage.getSignedUploadUrl({
      key: storageKey,
      bucket: "private",
      contentLength,
      contentType,
    });

    return { signedUrl, storageKey, name };
  });
