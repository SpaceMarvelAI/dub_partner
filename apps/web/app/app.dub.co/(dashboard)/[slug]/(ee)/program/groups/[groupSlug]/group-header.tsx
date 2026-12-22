"use client";

import { clientAccessCheck } from "@/lib/client-access-check";
import useGroup from "@/lib/swr/use-group";
import useProgram from "@/lib/swr/use-program";
import useWorkspace from "@/lib/swr/use-workspace";
import { DEFAULT_PARTNER_GROUP } from "@/lib/zod/schemas/groups";
import { GroupColorCircle } from "@/ui/partners/groups/group-color-circle";
import { Button, ChevronRight, useCopyToClipboard } from "@dub/ui";
import { cn, PARTNERS_DOMAIN } from "@dub/utils";
import { Link2, Plus } from "lucide-react";
import Link from "next/link";
import { redirect, useParams, usePathname } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { AddPartnersModal } from "./add-partners-modal";

export function GroupHeaderTitle() {
  const { group, loading } = useGroup();
  const { slug } = useWorkspace();

  if (loading) {
    return <div className="h-7 w-32 animate-pulse rounded-md bg-neutral-200" />;
  }

  if (!group) {
    redirect(`/${slug}/program/groups`);
  }

  return (
    <div className="flex min-w-0 items-center gap-3">
      <Link
        href={`/${slug}/program/groups`}
        className="hover:text-content-emphasis font-normal text-neutral-500"
      >
        Groups
      </Link>
      <ChevronRight className="size-2.5 shrink-0 text-neutral-500 [&_*]:stroke-2" />
      <span className="flex min-w-0 items-center gap-2">
        <GroupColorCircle group={group} />
        <span className="truncate">{group.name}</span>
      </span>
    </div>
  );
}

export function GroupHeaderControls() {
  const { group } = useGroup();
  const { program } = useProgram();
  const { role } = useWorkspace();
  const [, copyToClipboard] = useCopyToClipboard();
  const [isAdding, setIsAdding] = useState(false);

  const permissionsError = clientAccessCheck({
    action: "groups.write",
    role,
  }).error;

  if (!group || !program) return null;

  // the public page partners apply to this group from
  const shareUrl = `${PARTNERS_DOMAIN}/${program.slug}${
    group.slug === DEFAULT_PARTNER_GROUP.slug ? "" : `/${group.slug}`
  }`;

  return (
    <>
      <AddPartnersModal
        group={group}
        showModal={isAdding}
        setShowModal={setIsAdding}
      />
      <Button
        variant="secondary"
        text="Share"
        icon={<Link2 className="size-4" />}
        className="h-9 w-fit rounded-lg px-4"
        onClick={() =>
          toast.promise(copyToClipboard(shareUrl), {
            success: "Group page link copied!",
          })
        }
      />
      <Button
        variant="primary"
        text="Add partners"
        icon={<Plus className="size-4" />}
        className="h-9 w-fit rounded-lg px-4"
        disabledTooltip={permissionsError || undefined}
        onClick={() => setIsAdding(true)}
      />
    </>
  );
}

const TABS = [
  "overview",
  "partners",
  "rewards",
  "discounts",
  "links",
  "branding",
  "settings",
];

export function GroupHeaderTabs() {
  const pathname = usePathname();
  const { slug, groupSlug } = useParams<{ slug: string; groupSlug: string }>();

  return (
    <nav className="border-border-subtle mb-5 flex gap-6 overflow-x-auto border-b">
      {TABS.map((tab) => {
        const isActive = pathname.endsWith(`/${tab}`);
        return (
          <Link
            key={tab}
            href={`/${slug}/program/groups/${groupSlug}/${tab}`}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "border-b-2 pb-3 text-sm capitalize transition-colors",
              isActive
                ? "text-content-emphasis border-neutral-900 font-semibold"
                : "hover:text-content-emphasis border-transparent text-neutral-500",
            )}
          >
            {tab}
          </Link>
        );
      })}
    </nav>
  );
}
