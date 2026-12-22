import { PageContent } from "@/ui/layout/page-content";
import { PageWidthWrapper } from "@/ui/layout/page-width-wrapper";
import {
  GroupHeaderControls,
  GroupHeaderTabs,
  GroupHeaderTitle,
} from "./group-header";

export default function GroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <PageContent
      title={<GroupHeaderTitle />}
      controls={<GroupHeaderControls />}
    >
      <PageWidthWrapper className="pb-10">
        <GroupHeaderTabs />
        {children}
      </PageWidthWrapper>
    </PageContent>
  );
}
