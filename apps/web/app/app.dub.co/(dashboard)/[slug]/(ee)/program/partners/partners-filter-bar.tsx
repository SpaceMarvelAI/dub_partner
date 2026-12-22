"use client";

import {
  Checkbox,
  encodeRangeToken,
  FilterConfig,
  parseRangeToken,
  Popover,
} from "@dub/ui";
import { cn, pluralize } from "@dub/utils";
import {
  BarChart3,
  ChevronRight,
  Circle,
  ListFilter,
  Search,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { usePartnerFilters } from "./use-partner-filters";

/** Filters offered in the menu. Other filters only show up as chips (deep links). */
const MENU_FILTERS = [
  { key: "status", icon: Circle },
  { key: "groupId", icon: UserRound },
  { key: "totalClicks", icon: BarChart3 },
];

type Props = Pick<
  ReturnType<typeof usePartnerFilters>,
  | "filters"
  | "activeFilters"
  | "onSelect"
  | "onRemove"
  | "onRemoveFilter"
  | "onRemoveAll"
  | "setSelectedFilter"
>;

export function PartnersFilterBar({
  filters,
  activeFilters,
  onSelect,
  onRemove,
  onRemoveFilter,
  onRemoveAll,
  setSelectedFilter,
}: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  // option counts are only fetched for the open submenu
  useEffect(() => setSelectedFilter(openKey), [openKey]);

  const setOpen = (open: boolean) => {
    setIsOpen(open);
    if (!open) {
      setOpenKey(null);
      setQuery("");
    }
  };

  const getFilter = (key: string) =>
    filters.find((f) => f.key === key) as FilterConfig | undefined;

  const getActive = (key: string) => {
    const active = activeFilters.find((f) => f.key === key);
    if (!active) return null;
    return {
      values: "values" in active ? active.values : [active.value],
      negated: "operator" in active && active.operator.includes("NOT"),
    };
  };

  const openFilter = openKey ? getFilter(openKey) : undefined;
  const menuOrder = MENU_FILTERS.map((f) => f.key);
  const rank = (key: string) =>
    menuOrder.includes(key) ? menuOrder.indexOf(key) : menuOrder.length;

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Popover
        align="start"
        openPopover={isOpen}
        setOpenPopover={setOpen}
        popoverContentClassName="border-0 bg-transparent drop-shadow-none"
        content={
          <div className="flex w-full flex-col items-start gap-2 p-2 sm:w-auto sm:flex-row sm:p-0">
            <div className="border-border-subtle w-full rounded-xl border bg-white p-2 drop-shadow-lg sm:w-72">
              <div className="relative mb-2">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-neutral-400" />
                <input
                  type="text"
                  aria-label="Filter by"
                  placeholder="Filter by..."
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="w-full rounded-lg border border-neutral-200 pl-9 pr-3 text-sm placeholder:text-neutral-400 focus:border-neutral-500 focus:ring-0"
                />
              </div>
              {MENU_FILTERS.map(({ key, icon: Icon }) => {
                const filter = getFilter(key);
                if (
                  !filter ||
                  !filter.label.toLowerCase().includes(query.toLowerCase())
                )
                  return null;
                return (
                  <button
                    key={key}
                    type="button"
                    aria-expanded={openKey === key}
                    onClick={() => setOpenKey(key)}
                    onPointerEnter={(e) =>
                      e.pointerType === "mouse" && setOpenKey(key)
                    }
                    className={cn(
                      "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-neutral-900",
                      openKey === key && "bg-neutral-100 font-semibold",
                    )}
                  >
                    <Icon className="size-4 text-neutral-600" />
                    <span className="flex-1">{filter.label}</span>
                    <ChevronRight className="size-4 text-neutral-400" />
                  </button>
                );
              })}
            </div>

            {openFilter && (
              <div className="border-border-subtle w-full rounded-xl border bg-white p-2 drop-shadow-lg sm:mt-14 sm:w-64">
                <p className="px-3 py-1.5 text-sm text-neutral-500">
                  {openFilter.label}
                </p>
                {openFilter.type === "range" ? (
                  <RangeInputs
                    key={openFilter.key}
                    label={openFilter.label}
                    token={getActive(openFilter.key)?.values[0] as string}
                    onApply={(token) => {
                      if (token === "|") onRemoveFilter(openFilter.key);
                      else onSelect(openFilter.key, token);
                      setOpen(false);
                    }}
                  />
                ) : (
                  <div className="max-h-72 overflow-y-auto">
                    {openFilter.options?.map((option) => {
                      const checked = !!getActive(
                        openFilter.key,
                      )?.values.includes(option.value);
                      return (
                        <label
                          key={option.value}
                          className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm text-neutral-900 hover:bg-neutral-100"
                        >
                          <Checkbox
                            className="border-border-default size-5 rounded-md data-[state=checked]:bg-black"
                            checked={checked}
                            onCheckedChange={() =>
                              checked
                                ? onRemove(openFilter.key, option.value)
                                : onSelect(openFilter.key, option.value)
                            }
                          />
                          <span className="flex-1 truncate">
                            {option.label}
                          </span>
                          <span className="text-neutral-400">
                            {option.right}
                          </span>
                        </label>
                      );
                    }) ?? (
                      <p className="px-3 py-2 text-sm text-neutral-400">
                        Loading...
                      </p>
                    )}
                    {openFilter.options?.length === 0 && (
                      <p className="px-3 py-2 text-sm text-neutral-400">
                        No options
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        }
      >
        <button
          type="button"
          className="flex h-10 items-center gap-2 rounded-lg border border-neutral-200 bg-white px-4 text-sm font-medium text-neutral-900 hover:bg-neutral-50 data-[state=open]:border-neutral-400"
        >
          <ListFilter className="size-4" />
          Filter
        </button>
      </Popover>

      {[...activeFilters]
        .sort((a, b) => rank(a.key) - rank(b.key))
        .map(({ key }) => {
          const filter = getFilter(key);
          const active = getActive(key);
          if (!filter || !active) return null;

          const value = active.values[0];
          const label =
            filter.type === "range"
              ? filter.formatRangePillLabel?.(String(value))
              : active.values.length > 1
                ? `${active.values.length} ${pluralize(filter.label, active.values.length)}`
                : filter.options?.find((o) => o.value === value)?.label ??
                  filter.getOptionLabel?.(value, { key }) ??
                  "...";

          return (
            <div
              key={key}
              className="flex h-10 items-center gap-2 rounded-lg bg-neutral-100 pl-4 pr-2 text-sm"
            >
              <span className="text-neutral-600">{filter.label}</span>
              <span className="text-neutral-400">
                {active.negated ? "is not" : "is"}
              </span>
              <span className="max-w-48 truncate font-semibold text-neutral-900">
                {label}
              </span>
              <button
                type="button"
                aria-label={`Remove ${filter.label} filter`}
                onClick={() => onRemoveFilter(key)}
                className="self-start rounded p-1 text-neutral-500 hover:text-neutral-900"
              >
                <X className="size-3.5" />
              </button>
            </div>
          );
        })}

      {activeFilters.length > 0 && (
        <button
          type="button"
          onClick={onRemoveAll}
          className="px-2 text-sm text-neutral-600 hover:text-neutral-900"
        >
          Clear all
        </button>
      )}
    </div>
  );
}

function RangeInputs({
  label,
  token,
  onApply,
}: {
  label: string;
  token?: string;
  onApply: (token: string) => void;
}) {
  const applied = parseRangeToken(token);
  const [min, setMin] = useState(applied.min?.toString() ?? "");
  const [max, setMax] = useState(applied.max?.toString() ?? "");
  const toNumber = (v: string) => (v === "" ? undefined : Number(v));

  return (
    <form
      className="flex flex-col gap-2 px-3 pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        onApply(encodeRangeToken(toNumber(min), toNumber(max)));
      }}
    >
      {(
        [
          ["Min", min, setMin],
          ["Max", max, setMax],
        ] as const
      ).map(([bound, value, setValue]) => (
        <input
          key={bound}
          type="number"
          min={0}
          step={1}
          aria-label={`${bound} ${label.toLowerCase()}`}
          placeholder={bound}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-full rounded-lg border border-neutral-200 text-sm focus:border-neutral-500 focus:ring-0"
        />
      ))}
      <button
        type="submit"
        className="h-9 rounded-lg bg-neutral-900 text-sm font-medium text-white"
      >
        Apply
      </button>
    </form>
  );
}
