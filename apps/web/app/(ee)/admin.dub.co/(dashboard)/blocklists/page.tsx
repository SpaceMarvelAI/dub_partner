import { BlocklistsManager } from "./blocklists-manager";

export default function AdminBlocklistsPage() {
  return (
    <div className="mx-auto w-full max-w-screen-md divide-y divide-neutral-200 bg-white">
      <h2 className="px-5 py-6 text-xl font-semibold">Blocklists</h2>
      <BlocklistsManager />
    </div>
  );
}
