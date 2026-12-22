"use client";

import { mutatePrefix } from "@/lib/swr/mutate";
import { useApiMutation } from "@/lib/swr/use-api-mutation";
import { GroupProps } from "@/lib/types";
import {
  PartnerMultiSelect,
  PickedPartner,
} from "@/ui/partners/partner-multi-select";
import { Button, Modal } from "@dub/ui";
import { pluralize } from "@dub/utils";
import { Dispatch, SetStateAction, useState } from "react";
import { toast } from "sonner";

export function AddPartnersModal({
  group,
  showModal,
  setShowModal,
}: {
  group: GroupProps;
  showModal: boolean;
  setShowModal: Dispatch<SetStateAction<boolean>>;
}) {
  return (
    <Modal showModal={showModal} setShowModal={setShowModal}>
      <Content group={group} onClose={() => setShowModal(false)} />
    </Modal>
  );
}

function Content({
  group,
  onClose,
}: {
  group: GroupProps;
  onClose: () => void;
}) {
  const [partners, setPartners] = useState<PickedPartner[]>([]);
  const { makeRequest, isSubmitting } = useApiMutation();

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        await makeRequest(`/api/groups/${group.id}/partners`, {
          method: "POST",
          body: { partnerIds: partners.map((p) => p.id) },
          onSuccess: async () => {
            await Promise.all([
              mutatePrefix("/api/groups"),
              mutatePrefix("/api/partners"),
            ]);
            toast.success(
              `Moved ${partners.length} ${pluralize("partner", partners.length)} to ${group.name}`,
            );
            onClose();
          },
        });
      }}
    >
      <div className="px-6 pt-6">
        <h2 className="text-lg font-semibold text-neutral-900">Add partners</h2>
        <p className="mt-1 text-sm text-neutral-500">
          They move to {group.name} and get its rewards, discount and links.
        </p>
      </div>
      <div className="min-h-60 px-6 py-5">
        <PartnerMultiSelect
          selected={partners}
          onChange={setPartners}
          excludeGroupId={group.id}
        />
      </div>
      <div className="flex justify-end gap-2 border-t border-neutral-200 px-6 py-4">
        <Button
          type="button"
          variant="secondary"
          text="Cancel"
          className="h-9 w-fit"
          onClick={onClose}
        />
        <Button
          type="submit"
          text="Add partners"
          className="h-9 w-fit"
          loading={isSubmitting}
          disabled={!partners.length}
        />
      </div>
    </form>
  );
}
