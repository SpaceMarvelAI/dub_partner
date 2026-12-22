import { ratelimit } from "@/lib/upstash";
import { WorkspaceWithUsers } from "@/lib/types";
import { DubApiError } from "../errors";

// DP-7.3 — brand-new free workspaces get a tighter daily link-creation cap
// until they are old enough (or paid). Real new customers don't create
// thousands of links on day one; spammers do.
export const NEW_WORKSPACE_AGE_DAYS = 7;
export const NEW_WORKSPACE_LINKS_PER_DAY = 100;

export const isNewUnverifiedWorkspace = (
  workspace: Pick<WorkspaceWithUsers, "plan" | "createdAt">,
) =>
  workspace.plan === "free" &&
  Date.now() - new Date(workspace.createdAt).getTime() <
    NEW_WORKSPACE_AGE_DAYS * 24 * 60 * 60 * 1000;

export async function throwIfNewWorkspaceLinkLimitExceeded(
  workspace: Pick<WorkspaceWithUsers, "id" | "plan" | "createdAt">,
) {
  if (!isNewUnverifiedWorkspace(workspace)) return;

  const { success } = await ratelimit(NEW_WORKSPACE_LINKS_PER_DAY, "1 d").limit(
    `new-workspace-links:${workspace.id}`,
  );

  if (!success) {
    throw new DubApiError({
      code: "rate_limit_exceeded",
      message: `New workspaces can create up to ${NEW_WORKSPACE_LINKS_PER_DAY} links per day during their first ${NEW_WORKSPACE_AGE_DAYS} days. Upgrade your plan or try again tomorrow, or contact support to have the limit lifted.`,
    });
  }
}
