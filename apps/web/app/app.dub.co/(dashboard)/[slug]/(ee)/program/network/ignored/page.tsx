import { redirect } from "next/navigation";

export default async function ProgramPartnerNetworkIgnored(props: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await props.params;
  redirect(`/${slug}/program/network?tab=ignored`);
}
