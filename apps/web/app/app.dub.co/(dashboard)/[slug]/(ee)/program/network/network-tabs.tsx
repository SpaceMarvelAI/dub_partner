"use client";

import { ToggleGroup, useRouterStuff } from "@dub/ui";

export const NETWORK_TABS = [
  { value: "discover", label: "Discover" },
  { value: "invited", label: "Invited" },
  { value: "ignored", label: "Ignored" },
];

export function NetworkTabs() {
  const { searchParams, queryParams } = useRouterStuff();

  return (
    <ToggleGroup
      options={NETWORK_TABS}
      selected={searchParams.get("tab") ?? "discover"}
      selectAction={(tab) =>
        queryParams({ set: { tab }, del: ["page", "partnerId"] })
      }
      className="rounded-xl border-0 bg-neutral-100 p-1"
      optionClassName="h-7 px-3.5 text-sm font-medium"
      indicatorClassName="rounded-lg border-0 bg-white shadow-sm"
    />
  );
}
