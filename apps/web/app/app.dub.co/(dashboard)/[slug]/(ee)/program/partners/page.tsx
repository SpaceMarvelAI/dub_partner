import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { InvitePartnerButton } from "./invite-partner-button";
import { PartnersMenuPopover } from "./partners-menu-popover";
import { PartnersTable } from "./partners-table";

export default function ProgramPartners() {
  return (
    <PageContent
      title="Partners"
      controls={
        <>
          <PartnersMenuPopover />
          <InvitePartnerButton />
        </>
      }
    >
      <PageWidthWrapper>
        <PartnersTable />
      </PageWidthWrapper>
    </PageContent>
  );
}
