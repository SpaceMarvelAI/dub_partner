import { OG_AVATAR_URL, cn, timeAgo } from "@dub/utils";
import Link from "next/link";
import { useMessagesContext } from "./messages-context";

function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1") // Bold **text**
    .replace(/\*([^*]+)\*/g, "$1") // Italic *text*
    .replace(/__([^_]+)__/g, "$1") // Bold __text__
    .replace(/_([^_]+)_/g, "$1") // Italic _text_
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1") // Links [text](url)
    .replace(/`([^`]+)`/g, "$1") // Inline code `code`
    .replace(/#+\s+/g, "") // Headers
    .replace(/\n+/g, " ") // Newlines to spaces
    .trim();
}

function shortAge(date: Date) {
  const minutes = Math.floor((Date.now() - new Date(date).getTime()) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 60 / 24)}d`;
}

export function MessagesList({
  groupedMessages,
  activeId,
  minimal,
}: {
  // workspace design: larger avatars, short times, no unread dot
  minimal?: boolean;
  groupedMessages:
    | {
        id: string;
        name: string;
        image: string | null;
        messages: { text: string; subject: string | null; createdAt: Date }[];
        href: string;
        unread?: boolean;
      }[]
    | undefined;
  activeId?: string;
}) {
  const { setCurrentPanel } = useMessagesContext();

  return (
    <div className="flex w-full flex-col">
      {groupedMessages
        ? groupedMessages.map((group) => {
            const lastMessage = group.messages.at(-1);

            return (
              <Link
                key={group.id}
                href={group.href}
                onClick={() => setCurrentPanel("main")}
                className={cn(
                  "border-border-subtle flex w-full items-center gap-2.5 border-b bg-white px-6 py-4",
                  group.id === activeId ? "bg-bg-subtle" : "hover:bg-bg-muted",
                  minimal && [
                    "gap-3 hover:bg-white",
                    group.id === activeId ? "bg-white" : "bg-transparent",
                  ],
                )}
              >
                <div className="relative shrink-0">
                  <img
                    src={group.image || `${OG_AVATAR_URL}${group.name}`}
                    alt={`${group.name} avatar`}
                    className={cn("size-8 rounded-full", minimal && "size-10")}
                  />
                  {!minimal && group.unread && (
                    <div className="absolute -right-0.5 -top-0.5 size-3 rounded-full border-2 border-white bg-blue-600" />
                  )}
                </div>
                <div className="min-w-0 grow">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "text-content-emphasis min-w-0 truncate text-sm font-semibold",
                        minimal && !group.unread && "font-normal",
                      )}
                    >
                      {group.name}
                    </span>
                    {lastMessage && (
                      <span className="text-content-subtle whitespace-nowrap text-xs font-medium">
                        {minimal
                          ? shortAge(lastMessage.createdAt)
                          : timeAgo(lastMessage.createdAt, { withAgo: true })}
                      </span>
                    )}
                  </div>
                  <span className="text-content-subtle block truncate text-sm font-medium">
                    {lastMessage?.subject ||
                      (lastMessage?.text
                        ? stripMarkdown(lastMessage.text)
                        : null)}
                  </span>
                </div>
              </Link>
            );
          })
        : [...Array(3)].map((_, index) => (
            <div
              key={index}
              className="border-border-subtle flex w-full items-center gap-2.5 border-b bg-white px-6 py-4"
            >
              <div className="size-8 shrink-0 animate-pulse rounded-full bg-neutral-200" />
              <div className="min-w-0 grow">
                <div className="flex items-center justify-between gap-2">
                  <div className="h-5 w-20 animate-pulse rounded-md bg-neutral-200" />
                  <div className="h-4 w-10 animate-pulse rounded-md bg-neutral-200" />
                </div>
                <div className="mt-1 h-4 w-full animate-pulse rounded-md bg-neutral-200" />
              </div>
            </div>
          ))}
    </div>
  );
}
