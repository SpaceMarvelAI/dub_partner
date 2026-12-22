"use client";

import { useState } from "react";

export function RequestForm() {
  const [status, setStatus] = useState<"idle" | "sending" | "done" | "error">(
    "idle",
  );

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setStatus("sending");
        const f = new FormData(e.currentTarget);
        const res = await fetch("/api/legal/data-request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.fromEntries(f)),
        });
        setStatus(res.ok ? "done" : "error");
      }}
    >
      <input
        name="email"
        type="email"
        required
        placeholder="Your email"
        className="w-full rounded-md border border-neutral-300 p-2"
      />
      <select
        name="type"
        className="w-full rounded-md border border-neutral-300 p-2"
      >
        <option value="export">Copy of my data</option>
        <option value="deletion">Delete my data</option>
        <option value="correction">Correct my data</option>
        <option value="grievance">Grievance</option>
      </select>
      <textarea
        name="details"
        maxLength={2000}
        placeholder="Details (for example the short link you clicked)"
        className="h-28 w-full rounded-md border border-neutral-300 p-2"
      />
      <button
        disabled={status === "sending"}
        className="rounded-md bg-black px-4 py-2 text-white disabled:opacity-50"
      >
        Submit request
      </button>
      {status === "done" && <p>Request received. We will contact you.</p>}
      {status === "error" && <p>Something went wrong. Please try again.</p>}
    </form>
  );
}
