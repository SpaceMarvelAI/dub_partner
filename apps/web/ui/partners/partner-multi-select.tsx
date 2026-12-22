"use client";

import usePartners from "@/lib/swr/use-partners";
import { X } from "@/ui/shared/icons";
import { Search } from "lucide-react";
import { useState } from "react";
import { useDebounce } from "use-debounce";
import { PartnerAvatar } from "./partner-avatar";

export type PickedPartner = { id: string; name: string; image?: string | null };

// Search for partners and collect them as chips
export function PartnerMultiSelect({
  selected,
  onChange,
  excludeGroupId,
}: {
  selected: PickedPartner[];
  onChange: (partners: PickedPartner[]) => void;
  excludeGroupId?: string; // hide partners already in this group
}) {
  const [search, setSearch] = useState("");
  const [debounced] = useDebounce(search.trim(), 300);
  const { partners } = usePartners({
    query: { search: debounced, pageSize: 10 },
    enabled: Boolean(debounced),
  });

  const results = debounced
    ? partners?.filter(
        (p) =>
          p.groupId !== excludeGroupId && !selected.some((s) => s.id === p.id),
      )
    : undefined;

  return (
    <div>
      <div className="flex min-h-11 flex-wrap items-center gap-2 rounded-lg border border-neutral-300 px-3 py-1.5 focus-within:border-neutral-500">
        <Search className="size-4 shrink-0 text-neutral-400" />
        {selected.map((partner) => (
          <span
            key={partner.id}
            className="flex items-center gap-1.5 rounded-full bg-neutral-100 py-1 pl-1 pr-2 text-sm text-neutral-900"
          >
            <PartnerAvatar partner={partner} className="size-5" />
            {partner.name}
            <button
              type="button"
              aria-label={`Remove ${partner.name}`}
              onClick={() =>
                onChange(selected.filter((s) => s.id !== partner.id))
              }
              className="text-neutral-500 hover:text-neutral-900"
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        <input
          type="text"
          aria-label="Search partners"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          // Enter must not submit the surrounding form
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          placeholder={selected.length ? "" : "Search partners"}
          className="min-w-32 flex-1 border-0 p-1 text-sm focus:ring-0"
        />
      </div>
      {results && (
        <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-neutral-200 p-1">
          {results.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-neutral-500">
              No partners found
            </p>
          ) : (
            results.map((partner) => (
              <button
                key={partner.id}
                type="button"
                onClick={() => {
                  onChange([...selected, partner]);
                  setSearch("");
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-neutral-100"
              >
                <PartnerAvatar partner={partner} className="size-5" />
                <span className="truncate text-neutral-900">
                  {partner.name}
                </span>
                <span className="truncate text-neutral-500">
                  {partner.email}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
