import { constructMetadata } from "@dub/utils";
import { WaitlistForm } from "./form";

export const metadata = constructMetadata({
  title: "Join the waitlist",
  description: "Signups are invite-only. Join the waitlist.",
  noIndex: true,
});

export default function WaitlistPage() {
  return (
    <div className="relative mt-24 w-full max-w-md px-4">
      <h1 className="text-xl font-semibold">Join the waitlist</h1>
      <p className="mt-2 text-sm text-neutral-600">
        Signups are currently invite-only. Leave your email and we will reach
        out when access opens.
      </p>
      <WaitlistForm />
    </div>
  );
}
