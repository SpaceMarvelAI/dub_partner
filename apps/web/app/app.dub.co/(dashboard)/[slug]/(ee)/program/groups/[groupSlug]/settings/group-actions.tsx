"use client";

import { clientAccessCheck } from "@/lib/client-access-check";
import useGroup from "@/lib/swr/use-group";
import useGroups from "@/lib/swr/use-groups";
import useWorkspace from "@/lib/swr/use-workspace";
import { GroupExtendedProps } from "@/lib/types";
import { DEFAULT_PARTNER_GROUP } from "@/lib/zod/schemas/groups";
import { useConfirmSetDefaultGroupModal } from "@/ui/modals/confirm-set-default-group-modal";
import { useDeleteGroupModal } from "@/ui/modals/delete-group-modal";
import { Button } from "@dub/ui";
import { fetcher } from "@dub/utils";
import { useRouter } from "next/navigation";
import useSWR from "swr";

// Set as default / delete, for every group except the current default
export function GroupActions() {
  const { id: workspaceId } = useWorkspace();
  const { group } = useGroup();
  const { data } = useSWR<GroupExtendedProps[]>(
    workspaceId && group && group.slug !== DEFAULT_PARTNER_GROUP.slug
      ? `/api/groups?${new URLSearchParams({ workspaceId, groupIds: group.id, includeExpandedFields: "true" })}`
      : null,
    fetcher,
  );

  return data?.[0] ? <Actions group={data[0]} /> : null;
}

function Actions({ group }: { group: GroupExtendedProps }) {
  const router = useRouter();
  const { slug, role } = useWorkspace();
  const { groups } = useGroups();
  const currentDefault = groups?.find(
    (g) => g.slug === DEFAULT_PARTNER_GROUP.slug,
  );
  const permissionsError = clientAccessCheck({
    action: "groups.write",
    role,
  }).error;

  const { DeleteGroupModal, setShowDeleteGroupModal } = useDeleteGroupModal(
    group,
    () => router.push(`/${slug}/program/groups`),
  );
  const { openConfirmSetDefaultGroupModal, ConfirmSetDefaultGroupModal } =
    useConfirmSetDefaultGroupModal();

  return (
    <div className="flex justify-end gap-2">
      <DeleteGroupModal />
      {ConfirmSetDefaultGroupModal}
      {currentDefault && (
        <Button
          variant="secondary"
          text="Set as default"
          className="h-9 w-fit"
          disabledTooltip={permissionsError || undefined}
          onClick={() =>
            openConfirmSetDefaultGroupModal({
              currentDefaultGroup: currentDefault,
              newDefaultGroup: group,
            })
          }
        />
      )}
      <Button
        variant="danger"
        text="Delete group"
        className="h-9 w-fit"
        disabledTooltip={permissionsError || undefined}
        onClick={() => setShowDeleteGroupModal(true)}
      />
    </div>
  );
}
