"use client";

import useWorkspace from "@/lib/swr/use-workspace";
import { useImportFirstPromoterModal } from "@/ui/modals/import-firstpromoter-modal";
import { useImportLemonSqueezyModal } from "@/ui/modals/import-lemonsqueezy-modal";
import { useImportPartnersModal } from "@/ui/modals/import-partners-modal";
import { useImportPartnerStackModal } from "@/ui/modals/import-partnerstack-modal";
import { useImportRewardfulModal } from "@/ui/modals/import-rewardful-modal";
import { useImportTapfiliateModal } from "@/ui/modals/import-tapfiliate-modal";
import { useImportToltModal } from "@/ui/modals/import-tolt-modal";
import { Button } from "@dub/ui";
import { useRouter } from "next/navigation";

export function PartnersMenuPopover() {
  const router = useRouter();
  const { slug } = useWorkspace();

  const { ImportPartnersModal } = useImportPartnersModal();
  const { ImportToltModal } = useImportToltModal();
  const { ImportRewardfulModal } = useImportRewardfulModal();
  const { ImportPartnerStackModal } = useImportPartnerStackModal();
  const { ImportFirstPromoterModal } = useImportFirstPromoterModal();
  const { ImportTapfiliateModal } = useImportTapfiliateModal();
  const { ImportLemonSqueezyModal } = useImportLemonSqueezyModal();

  return (
    <>
      <ImportPartnersModal />
      <ImportToltModal />
      <ImportRewardfulModal />
      <ImportFirstPromoterModal />
      <ImportPartnerStackModal />
      <ImportTapfiliateModal />
      <ImportLemonSqueezyModal />
      <Button
        onClick={() => router.push(`/${slug}/program/partners?import=partners`)}
        variant="secondary"
        text="Import"
        className="h-9 w-fit rounded-lg px-4"
      />
    </>
  );
}
