"use client";

import useWorkspace from "@/lib/swr/use-workspace";
import { cn } from "@dub/utils";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";

const TABS = [
  { id: "links", label: "Links" },
  { id: "customers", label: "Customers" },
  { id: "payouts", label: "Payouts" },
  { id: "comments", label: "Comments" },
];

export function PartnerNav() {
  const { partnerId } = useParams() as { partnerId: string };
  const { slug: workspaceSlug } = useWorkspace();
  const pathname = usePathname();
  const basePath = `/${workspaceSlug}/program/partners/${partnerId}`;

  return (
    <nav className="border-border-subtle mt-4 flex gap-6 overflow-x-auto border-b">
      {TABS.map(({ id, label }) => {
        const isSelected = pathname.endsWith(`/${id}`);
        return (
          <Link
            key={id}
            href={`${basePath}/${id}`}
            aria-current={isSelected ? "page" : undefined}
            className={cn(
              "border-b-2 pb-3 text-sm transition-colors",
              isSelected
                ? "text-content-emphasis border-neutral-900 font-semibold"
                : "hover:text-content-emphasis border-transparent text-neutral-500",
            )}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
