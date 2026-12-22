import { Wordmark } from "@dub/ui";

export function SidePanel() {
  return (
    <div className="relative hidden h-full flex-col items-center justify-center gap-4 border-l border-black/5 bg-neutral-50 p-8 min-[900px]:flex lg:p-14">
      <Wordmark className="h-10" />
      <p className="text-content-default max-w-[370px] text-pretty text-center text-xl font-medium">
        Run your partner program and track every click, lead and sale.
      </p>
    </div>
  );
}
