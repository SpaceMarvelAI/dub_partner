import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import { CreateGroupButton } from "./create-group-button";
import { GroupsTable } from "./groups-table";

export default function ProgramPartnersGroups() {
  return (
    <PageContent title="Groups" controls={<CreateGroupButton />}>
      <PageWidthWrapper>
        <GroupsTable />
      </PageWidthWrapper>
    </PageContent>
  );
}
