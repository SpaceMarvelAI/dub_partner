import { cn } from "@dub/utils";
import { PropsWithChildren } from "react";
import {
  PageContentHeader,
  PageContentHeaderProps,
} from "./page-content-header";

export * from "./page-content-old";

export function PageContent({
  className,
  contentWrapperClassName,
  children,
  ...headerProps
}: PropsWithChildren<
  {
    className?: string;
    contentWrapperClassName?: string;
  } & PageContentHeaderProps
>) {
  return (
    <div
      data-page
      className={cn(
        "flex min-h-full flex-col rounded-t-[inherit] bg-neutral-100 lg:bg-white",
        className,
      )}
    >
      <PageContentHeader {...headerProps} />
      <div
        data-page-body
        className={cn(
          "flex-1 rounded-t-[inherit] bg-white pt-3 lg:pt-5",
          contentWrapperClassName,
        )}
      >
        {children}
      </div>
    </div>
  );
}
