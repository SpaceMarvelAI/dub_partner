"use client";

import { AnimatedSizeContainer } from "@dub/ui";
import { AuthMethodsSeparator } from "../auth-methods-separator";
import { SpaceMarvelLoginButton } from "../spacemarvel-button";
import { SignUpEmail } from "./signup-email";
import { SignUpOAuth } from "./signup-oauth";

export const SignUpForm = ({
  methods = ["email", "google", "github"],
  spaceMarvelHref,
}: {
  methods?: ("email" | "google" | "github")[];
  spaceMarvelHref?: string;
}) => {
  return (
    <AnimatedSizeContainer height>
      <div className="flex flex-col gap-3 p-1">
        {spaceMarvelHref && (
          <>
            <SpaceMarvelLoginButton href={spaceMarvelHref} />
            <AuthMethodsSeparator />
          </>
        )}
        {methods.includes("email") && <SignUpEmail />}
        {methods.length && <AuthMethodsSeparator />}
        <SignUpOAuth methods={methods} />
      </div>
    </AnimatedSizeContainer>
  );
};
