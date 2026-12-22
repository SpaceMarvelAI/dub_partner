"use client";

import { useState } from "react";
import { toast } from "sonner";

export function ReportActions({ id, matched }: { id: string; matched: boolean }) {
  const [pending, setPending] = useState(false);

  const run = async (action: "disable_link" | "dismiss", disableWorkspace = false) => {
    const reason = window.prompt("Reason (recorded in the audit log):");
    if (!reason) return;
    setPending(true);
    const res = await fetch(`/api/admin/abuse-reports/${id}`, {
      method: "POST",
      body: JSON.stringify({ action, disableWorkspace, reason }),
    });
    setPending(false);
    if (res.ok) {
      toast.success("Done");
      window.location.reload();
    } else {
      toast.error((await res.text()) || "Failed");
    }
  };

  const btn = "rounded-md px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50";
  return (
    <div className="flex gap-2">
      <button disabled={pending || !matched} className={`${btn} bg-red-600`} onClick={() => run("disable_link")}>
        Disable link
      </button>
      <button disabled={pending || !matched} className={`${btn} bg-red-800`} onClick={() => run("disable_link", true)}>
        Disable link + workspace
      </button>
      <button disabled={pending} className={`${btn} bg-neutral-700`} onClick={() => run("dismiss")}>
        Dismiss
      </button>
    </div>
  );
}
