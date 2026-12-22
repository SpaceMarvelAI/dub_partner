"use client";

import { cn } from "@dub/utils";
import { Logo } from "./logo";
import { Wordmark } from "./wordmark";

export function NavWordmark({
  variant = "full",
  className,
}: {
  variant?: "full" | "symbol";
  isInApp?: boolean;
  className?: string;
}) {
  return variant === "full" ? (
    <Wordmark className={className} />
  ) : (
    <Logo className={cn("h-8 w-8", className)} />
  );
}
