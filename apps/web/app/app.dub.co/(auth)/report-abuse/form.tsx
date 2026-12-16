"use client";

import { Button } from "@dub/ui";
import { useState } from "react";

const inputCls =
  "block w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-500 focus:outline-none";

export function ReportAbuseForm({ defaultUrl }: { defaultUrl: string }) {
  const [state, setState] = useState<"idle" | "pending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);

  if (state === "done") {
    return (
      <p className="mt-6 text-sm text-neutral-700">
        Thanks. Your report has been received.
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
        const res = await fetch("/api/abuse/report", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (res.ok) return setState("done");
        setError((await res.json().catch(() => null))?.error ?? "Failed.");
        setState("idle");
      }}
    >
      <input name="url" required defaultValue={defaultUrl} placeholder="Link URL (https://...)" className={inputCls} />
      <select name="reason" required className={inputCls} defaultValue="phishing">
        <option value="phishing">Phishing</option>
        <option value="malware">Malware</option>
        <option value="spam">Spam</option>
        <option value="copyright">Copyright</option>
        <option value="other">Other</option>
      </select>
      <textarea name="details" rows={4} maxLength={5000} placeholder="Details (optional)" className={inputCls} />
      <input name="reporterName" placeholder="Your name (optional)" className={inputCls} />
      <input name="reporterEmail" type="email" required placeholder="Your email" className={inputCls} />
      {error && <p className="text-sm text-red-600">{error}</p>}
      <Button type="submit" text="Submit report" loading={state === "pending"} />
    </form>
  );
}
