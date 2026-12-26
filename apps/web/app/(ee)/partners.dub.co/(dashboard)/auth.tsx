"use client";

import usePartnerProfile from "@/lib/swr/use-partner-profile";
import useRefreshSession from "@/lib/swr/use-refresh-session";
import LayoutLoader from "@/ui/layout/layout-loader";
import { BRAND_PARTNERS_URL } from "@dub/utils";
import { redirect, usePathname, useSearchParams } from "next/navigation";
import { ReactNode, useEffect } from "react";
import { toast } from "sonner";

const ERROR_CODES = {
  unauthorized: `Unauthorized. You must be logged in ${BRAND_PARTNERS_URL} to continue.`,
  partner_not_found: "Partner profile not found.",
  invalid_state:
    "Invalid or expired state. Please try again from the beginning.",
  paypal_email_not_verified:
    "PayPal email address is not verified. Please verify your email address in PayPal and try again.",
  paypal_account_already_in_use:
    "The PayPal account you're trying to connect is already in use by another partner. Please use a different PayPal account.",
} as const;

export function PartnerProfileAuth({ children }: { children: ReactNode }) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { loading: sessionLoading, missing: noPartner } =
    useRefreshSession("defaultPartnerId");
  const { partner, error } = usePartnerProfile();

  useEffect(() => {
    const error = searchParams?.get("error");

    if (error) {
      toast.error(ERROR_CODES[error] || error);
    }
  }, [searchParams]);

  // signed in but no partner profile yet, e.g. a new invitee
  if (noPartner) {
    redirect(`/onboarding?next=${encodeURIComponent(pathname)}`);
  }

  const loading = sessionLoading || (!partner && !error);

  if (loading) {
    return <LayoutLoader />;
  }

  if (!loading && error && error.status === 404) {
    redirect("/onboarding");
  }

  return children;
}
