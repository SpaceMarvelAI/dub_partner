import { GroupActions } from "./group-actions";
import { GroupAdditionalSettings } from "./group-additional-settings";
import { GroupSettings } from "./group-settings";

export default function GroupSettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <GroupSettings />
      <GroupAdditionalSettings />
      <GroupActions />
    </div>
  );
}
