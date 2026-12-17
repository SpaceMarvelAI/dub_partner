"use client";

import { SpaceMarvelLiveSync } from "@/ui/auth/spacemarvel-live-sync";
import { SessionProvider } from "next-auth/react";
import { ReactNode, Suspense } from "react";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <SpaceMarvelLiveSync />
      <Suspense>{children}</Suspense>
    </SessionProvider>
  );
}
