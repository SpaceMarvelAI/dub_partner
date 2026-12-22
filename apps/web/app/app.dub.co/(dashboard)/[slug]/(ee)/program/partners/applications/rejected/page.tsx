import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { ApplicationsTabs } from "../applications-tabs";
import { ProgramPartnersApplicationsPageClient } from "../page-client";

export default function ProgramPartnersRejectedApplications() {
  return (
    <PageContent
      title="Applications"
      controls={<ApplicationsTabs status="rejected" />}
    >
      <PageWidthWrapper className="pb-6">
        <ProgramPartnersApplicationsPageClient status="rejected" />
      </PageWidthWrapper>
    </PageContent>
  );
}
