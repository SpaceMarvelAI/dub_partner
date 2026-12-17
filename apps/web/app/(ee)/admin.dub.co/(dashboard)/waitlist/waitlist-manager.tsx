"use client";

import { Button } from "@dub/ui";
import { fetcher } from "@dub/utils";
import { useState } from "react";
import { toast } from "sonner";
import useSWR from "swr";

type Entry = { id: string; email: string; createdAt: string };

export function WaitlistManager() {
  const { data, mutate } = useSWR<Entry[]>("/api/admin/waitlist", fetcher);
  const [pending, setPending] = useState(false);

  if (!data) return <p className="px-5 py-6 text-sm text-neutral-500">Loading...</p>;

  const remove = async (id: string) => {
    setPending(true);
    const res = await fetch("/api/admin/waitlist", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    setPending(false);
    if (res.ok) {
      toast.success("Removed");
      mutate();
    } else {
      toast.error((await res.json().catch(() => null))?.error ?? "Failed");
    }
  };

  return (
    <div className="flex flex-col gap-3 px-5 py-6 text-sm">
      <div className="flex items-center justify-between">
        <h3 className="font-medium">Entries ({data.length}, newest 200)</h3>
        <Button
          text="Copy emails"
          className="w-32"
          onClick={() => {
            navigator.clipboard.writeText(data.map((e) => e.email).join(", "));
            toast.success("Copied");
          }}
        />
      </div>
      <ul className="flex flex-col divide-y divide-neutral-100">
        {data.map((e) => (
          <li key={e.id} className="flex items-center justify-between py-2">
            <span className="break-all">{e.email}</span>
            <span className="ml-auto mr-4 whitespace-nowrap text-xs text-neutral-500">
              {new Date(e.createdAt).toLocaleString()}
            </span>
            <button
              disabled={pending}
              onClick={() => remove(e.id)}
              className="rounded-md bg-red-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
