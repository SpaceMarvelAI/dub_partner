import { constructMetadata } from "@dub/utils";
import { ReportAbuseForm } from "./form";

export const metadata = constructMetadata({
  title: "Report abuse",
  description: "Report a malicious or abusive short link.",
  noIndex: true,
});

export default async function ReportAbusePage(props: {
  searchParams: Promise<{ link?: string }>;
}) {
  const { link } = await props.searchParams;
  return (
    <div className="relative mt-24 w-full max-w-md px-4">
      <h1 className="text-xl font-semibold">Report abuse</h1>
      <p className="mt-2 text-sm text-neutral-600">
        No account needed. We review reports and respond per our abuse policy.
      </p>
      <ReportAbuseForm defaultUrl={link ?? ""} />
    </div>
  );
}
