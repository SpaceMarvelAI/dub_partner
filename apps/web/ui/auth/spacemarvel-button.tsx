import { SpaceMarvelIcon } from "./spacemarvel-icon";

/**
 * "Continue with SpaceMarvel" - a full-page navigation to the SSO entrypoint
 * (not a fetch), styled like the Google/GitHub buttons.
 *
 * Renders nothing when no href is given, i.e. when the `spacemarvel` provider
 * is not configured.
 */
export function SpaceMarvelLoginButton({
  href,
  className,
}: {
  href?: string | null;
  className?: string;
}) {
  if (!href) {
    return null;
  }

  return (
    <a
      href={href}
      className={[
        // Same base + secondary variant classes as @dub/ui's <Button>.
        "group flex h-10 w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-3 text-sm transition-all",
        "border-border-subtle bg-bg-default text-content-emphasis hover:bg-bg-muted focus-visible:border-border-emphasis outline-none",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <SpaceMarvelIcon className="size-4 text-neutral-800" />
      <div className="min-w-0 truncate">Continue with SpaceMarvel</div>
    </a>
  );
}
