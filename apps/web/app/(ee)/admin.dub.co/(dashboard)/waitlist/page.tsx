import { WaitlistManager } from "./waitlist-manager";

export default function AdminWaitlistPage() {
  return (
    <div className="mx-auto w-full max-w-screen-md divide-y divide-neutral-200 bg-white">
      <h2 className="px-5 py-6 text-xl font-semibold">Waitlist</h2>
      <WaitlistManager />
    </div>
  );
}
