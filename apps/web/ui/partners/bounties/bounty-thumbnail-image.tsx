import { BountyProps } from "@/lib/types";
import { cn, ASSETS_BASE_URL } from "@dub/utils";

export function BountyThumbnailImage({
  bounty,
  className,
}: {
  bounty: Pick<BountyProps, "type">;
  className?: string;
}) {
  return (
    <img
      {...(bounty.type === "performance"
        ? {
            src: `${ASSETS_BASE_URL}/icons/trophy.webp`,
            alt: "Trophy thumbnail",
          }
        : {
            src: `${ASSETS_BASE_URL}/icons/heart.webp`,
            alt: "Heart thumbnail",
          })}
      className={cn("size-full object-contain", className)}
    />
  );
}
