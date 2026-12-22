import { BRAND_LOGO_URL, BRAND_NAME, cn } from "@dub/utils";

export function Logo({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={BRAND_LOGO_URL || "/_brand/logo.png"}
      alt={BRAND_NAME}
      className={cn("h-10 w-10 object-contain", className)}
    />
  );
}
