import { getCustomDomainProvider } from "@/lib/api/domains/provider";
import { withAdmin } from "@/lib/auth";
import { NextResponse } from "next/server";

// POST /api/admin/domains/refresh
export const POST = withAdmin(async ({ req }) => {
  const { domain } = await req.json();

  const provider = getCustomDomainProvider();
  const remove =
    provider.name !== "vercel"
      ? await provider.detach(domain)
      : await fetch(
    `https://api.vercel.com/v9/projects/${process.env.VERCEL_PROJECT_ID}/domains/${domain}?teamId=${process.env.TEAM_ID_VERCEL}`,
    {
      headers: {
        Authorization: `Bearer ${process.env.VERCEL_API_KEY}`,
      },
      method: "DELETE",
    },
  ).then((res) => res.json());
  const add = await provider.attach(domain);

  console.log({ remove, add });

  return NextResponse.json({ success: true });
});
