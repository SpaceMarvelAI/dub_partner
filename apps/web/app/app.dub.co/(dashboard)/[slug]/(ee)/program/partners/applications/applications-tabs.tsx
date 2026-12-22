"use client";

import usePartnersCount from "@/lib/swr/use-partners-count";
import useWorkspace from "@/lib/swr/use-workspace";
import { ToggleGroup } from "@dub/ui";
import { useRouter } from "next/navigation";

export function ApplicationsTabs({
  status,
}: {
  status: "pending" | "rejected";
}) {
  const router = useRouter();
  const { slug } = useWorkspace();
  const { partnersCount } = usePartnersCount<number>({
    status: "pending",
    ignoreParams: true,
  });

  return (
    <ToggleGroup
      options={[
        {
          value: "pending",
          label: `Pending${partnersCount ? ` · ${partnersCount}` : ""}`,
        },
        { value: "rejected", label: "Rejected" },
      ]}
      selected={status}
      selectAction={(value) =>
        router.push(
          `/${slug}/program/partners/applications${value === "rejected" ? "/rejected" : ""}`,
        )
      }
      className="rounded-xl border-0 bg-neutral-100 p-1"
      optionClassName="h-7 px-3.5 text-sm font-medium"
      indicatorClassName="rounded-lg border-0 bg-white shadow-sm"
    />
  );
}
