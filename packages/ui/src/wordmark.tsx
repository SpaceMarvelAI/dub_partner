import { BRAND_LOGO_URL, BRAND_NAME, cn } from "@dub/utils";

export function Wordmark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={BRAND_LOGO_URL || "/_brand/wordmark.png"}
      alt={BRAND_NAME}
      // the file is black on transparent
      className={cn("h-6 w-auto object-contain dark:invert", className)}
    />
  );
}
