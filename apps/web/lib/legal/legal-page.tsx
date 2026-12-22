import { ReactNode } from "react";
import { LEGAL } from "./config";

const LINKS = [
  ["/legal/terms", "Terms of Service"],
  ["/legal/acceptable-use", "Acceptable Use"],
  ["/legal/dpa", "DPA"],
  ["/legal/privacy", "Privacy"],
  ["/legal/grievance", "Grievance Officer"],
  ["/legal/data-request", "Data Request"],
];

export function LegalPage({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-12 text-sm leading-6 text-neutral-700">
      <div className="mb-8 rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-900">
        <strong>DRAFT - not legal advice.</strong> This document is a draft
        pending review by counsel and is not yet in force. Bracketed values are
        placeholders.
      </div>
      <h1 className="text-3xl font-semibold text-neutral-900">{title}</h1>
      <p className="mt-1 text-neutral-500">
        {LEGAL.brand}, operated by {LEGAL.company}. Last updated:{" "}
        {LEGAL.lastUpdated}
      </p>
      <div className="mt-8 space-y-4 [&_h2]:mt-8 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-neutral-900 [&_ul]:list-disc [&_ul]:pl-6">
        {children}
      </div>
      <nav className="mt-12 flex flex-wrap gap-x-4 gap-y-2 border-t pt-6">
        {LINKS.map(([href, label]) => (
          <a key={href} href={href} className="underline">
            {label}
          </a>
        ))}
      </nav>
    </main>
  );
}
