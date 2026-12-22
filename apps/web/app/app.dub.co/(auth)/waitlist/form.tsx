"use client";

import { Button } from "@dub/ui";
import { useState } from "react";

const inputCls =
  "block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-500 focus:outline-none";

export function WaitlistForm() {
  const [state, setState] = useState<"idle" | "pending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  if (state === "done") {
    return (
      <p className="mt-6 text-sm text-neutral-700">
        Thanks, you are on the list.
      </p>
    );
  }

  return (
    <form
      className="mt-6 flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setState("pending");
        setError(null);
        const body = Object.fromEntries(new FormData(e.currentTarget));
        const res = await fetch("/api/waitlist", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (res.ok) return setState("done");
        setError((await res.json().catch(() => null))?.error ?? "Failed.");
        setState("idle");
      }}
    >
      <input name="email" type="email" required placeholder="Your email" className={inputCls} />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <Button type="submit" text="Join waitlist" loading={state === "pending"} />
    </form>
  );
}
