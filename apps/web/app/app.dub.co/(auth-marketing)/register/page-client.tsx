"use client";

import { testIds } from "@/lib/e2e/test-ids";
import { AuthAlternativeBanner } from "@/ui/auth/auth-alternative-banner";
import {
  RegisterProvider,
  useRegisterContext,
} from "@/ui/auth/register/context";
import { SignUpForm } from "@/ui/auth/register/signup-form";
import { VerifyEmailForm } from "@/ui/auth/register/verify-email-form";
import { BRAND_PARTNERS_URL, truncate } from "@dub/utils";
import Link from "next/link";

export default function RegisterPageClient({
  spaceMarvelHref,
}: {
  spaceMarvelHref?: string;
}) {
  return (
    <RegisterProvider>
      <RegisterFlow spaceMarvelHref={spaceMarvelHref} />
    </RegisterProvider>
  );
}

function SignUp({ spaceMarvelHref }: { spaceMarvelHref?: string }) {
  return (
    <>
      <div className="w-full max-w-sm">
        <h3 className="text-center text-xl font-semibold">
          Create your SpaceMarvel account
        </h3>
        <div className="mt-8">
          <SignUpForm spaceMarvelHref={spaceMarvelHref} />
        </div>
        <p className="mt-6 text-center text-sm font-medium text-neutral-500">
          Already have an account?&nbsp;
          <Link
            href="/login"
            className="font-semibold text-neutral-700 transition-colors hover:text-neutral-900"
          >
            Log in
          </Link>
        </p>

        <div className="mt-12 w-full">
          <AuthAlternativeBanner
            text="Looking for your SpaceMarvel partner account?"
            cta="Sign up as a partner"
            href={`${BRAND_PARTNERS_URL}/register`}
          />
        </div>
      </div>
    </>
  );
}

function Verify() {
  const { email } = useRegisterContext();

  return (
    <>
      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center gap-1 text-center">
          <h3
            className="text-center text-xl font-semibold"
            data-testid={testIds.auth.verifyEmailHeading}
          >
            Verify your email address
          </h3>
          <p className="text-base font-medium text-neutral-500">
            Enter the six digit verification code sent to{" "}
            <strong className="font-semibold text-neutral-600" title={email}>
              {truncate(email, 30)}
            </strong>
          </p>
        </div>
        <div className="mt-12">
          <VerifyEmailForm />
        </div>
      </div>
    </>
  );
}

const RegisterFlow = ({ spaceMarvelHref }: { spaceMarvelHref?: string }) => {
  const { step } = useRegisterContext();

  if (step === "signup") return <SignUp spaceMarvelHref={spaceMarvelHref} />;
  if (step === "verify") return <Verify />;
};
