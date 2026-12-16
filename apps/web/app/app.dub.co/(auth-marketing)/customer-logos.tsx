"use client";

import { cn, ASSETS_BASE_URL } from "@dub/utils";

const CUSTOMER_LOGOS: { name: string; src: string; className?: string }[] = [
  {
    name: "Framer",
    src: `${ASSETS_BASE_URL}/companies/framer.svg`,
    className: "h-6",
  },
  {
    name: "Granola",
    src: `${ASSETS_BASE_URL}/companies/granola.svg`,
    className: "h-5",
  },
  { name: "Buffer", src: `${ASSETS_BASE_URL}/companies/buffer.svg` },
  {
    name: "Copper",
    src: `${ASSETS_BASE_URL}/companies/copper.svg`,
    className: "h-4",
  },
  {
    name: "Perplexity",
    src: `${ASSETS_BASE_URL}/companies/perplexity.svg`,
    className: "h-5",
  },
  { name: "Wispr Flow", src: `${ASSETS_BASE_URL}/companies/flow.svg` },
];

export function CustomerLogos() {
  return (
    <div className="relative z-10 mx-auto flex max-w-md flex-wrap items-center justify-center gap-x-14 gap-y-8 px-8 pb-12 pt-6 lg:px-10">
      {CUSTOMER_LOGOS.map((logo, index) => (
        <img
          key={logo.name}
          src={logo.src}
          alt={logo.name}
          className={cn(
            "animate-fade-in-blur h-5 w-auto opacity-0 [animation-fill-mode:forwards]",
            logo.className,
          )}
          style={{ animationDelay: `${500 + index * 120}ms` }}
        />
      ))}
    </div>
  );
}
