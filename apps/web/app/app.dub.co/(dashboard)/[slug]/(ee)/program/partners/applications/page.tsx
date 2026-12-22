import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { ApplicationsTabs } from "./applications-tabs";
import { ProgramPartnersApplicationsPageClient } from "./page-client";

export default function ProgramPartnersApplications() {
  return (
    <PageContent
      title="Applications"
      controls={<ApplicationsTabs status="pending" />}
    >
      <PageWidthWrapper className="pb-6">
        <ProgramPartnersApplicationsPageClient status="pending" />
      </PageWidthWrapper>
    </PageContent>
  );
}
