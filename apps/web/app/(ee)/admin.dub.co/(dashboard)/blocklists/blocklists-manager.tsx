"use client";

import { Button } from "@dub/ui";
import { fetcher } from "@dub/utils";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";

const LISTS = [
  { key: "terms", label: "Blocked terms" },
  { key: "domains", label: "Blocked domains" },
  { key: "whitelistedDomains", label: "Whitelisted domains (override blocks)" },
  { key: "keys", label: "Blocked link keys (regex)" },
  { key: "emails", label: "Blocked emails (regex)" },
  { key: "emailDomainTerms", label: "Blocked email domain terms" },
  { key: "customDomainTerms", label: "Blocked custom domain terms" },
  { key: "reservedUsernames", label: "Reserved usernames" },
  { key: "referrers", label: "Allowed referrers (ALLOW list: once non-empty, all others are blocked)" },
] as const;

const inputCls =
  "block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-500 focus:outline-none";

function ListEditor({
  listKey,
  label,
  entries,
  mutate,
}: {
  listKey: string;
  label: string;
  entries: string[];
  mutate: () => void;
}) {
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);

  const call = async (method: "POST" | "DELETE", v: string) => {
    setPending(true);
    const res = await fetch("/api/admin/blocklist", {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: listKey, value: v }),
    });
    setPending(false);
    if (res.ok) {
      toast.success(method === "POST" ? "Added" : "Removed");
      setValue("");
      mutate();
    } else {
      toast.error((await res.json().catch(() => null))?.error ?? "Failed");
    }
  };

  return (
    <div className="flex flex-col gap-3 px-5 py-6 text-sm">
      <h3 className="font-medium">
        {label} ({entries.length})
      </h3>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) call("POST", value.trim());
        }}
      >
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={`Add to ${label.toLowerCase()}`}
          className={inputCls}
        />
        <Button type="submit" text="Add" loading={pending} className="w-24" />
      </form>
      <ul className="flex max-h-80 flex-col divide-y divide-neutral-100 overflow-auto">
        {entries.map((entry) => (
          <li key={entry} className="flex items-center justify-between py-2">
            <span className="break-all">{entry}</span>
            <button
              disabled={pending}
              onClick={() => call("DELETE", entry)}
              className="ml-4 rounded-md bg-red-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function BlocklistsManager() {
  const { data, mutate } = useSWR<Record<string, string[]>>(
    "/api/admin/blocklist",
    fetcher,
  );

  if (!data) return <p className="px-5 py-6 text-sm text-neutral-500">Loading...</p>;

  return (
    <>
      {LISTS.map(({ key, label }) => (
        <ListEditor
          key={key}
          listKey={key}
          label={label}
          entries={data[key] ?? []}
          mutate={() => mutate()}
        />
      ))}
    </>
  );
}
