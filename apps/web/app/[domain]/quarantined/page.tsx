import { ShieldSlash } from "@dub/ui";
import { constructMetadata } from "@dub/utils";

export const revalidate = false; // cache indefinitely

export const metadata = constructMetadata({
  title: "Link blocked",
  description: "This link was blocked because its destination may be unsafe.",
  noIndex: true,
});

export function generateStaticParams() {
  return [];
}

// DP-4.3: shown to visitors instead of redirecting when a link is quarantined.
export default function QuarantinedPage() {
  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
      <ShieldSlash className="size-12 text-neutral-900" />
      <h1 className="mt-6 text-3xl font-medium text-neutral-900">
        Link blocked
      </h1>
      <p className="mt-4 text-base text-neutral-700">
        We stopped this link because its destination was flagged as potentially
        harmful (malware or phishing). For your safety, we have not redirected
        you.
      </p>
      <p className="mt-4 text-sm text-neutral-500">
        If you own this link and think this is a mistake, reply to the email we
        sent you or contact support to appeal.
      </p>
    </div>
  );
}
