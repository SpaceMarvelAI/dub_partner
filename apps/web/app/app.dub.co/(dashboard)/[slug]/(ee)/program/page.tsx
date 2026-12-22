import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import SimpleDateRangePicker from "@/ui/shared/simple-date-range-picker";
import ProgramOverviewPageClient from "./page-client";
import { InvitePartnerButton } from "./partners/invite-partner-button";

export default async function ProgramOverviewPage() {
  return (
    <PageContent
      title="Overview"
      controls={
        <>
          <SimpleDateRangePicker align="end" className="w-fit" />
          <InvitePartnerButton />
        </>
      }
    >
      <PageWidthWrapper className="mb-10">
        <ProgramOverviewPageClient />
      </PageWidthWrapper>
    </PageContent>
  );
}
