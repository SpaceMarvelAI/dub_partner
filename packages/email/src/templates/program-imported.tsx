import { DUB_WORDMARK, BRAND_APP_URL, BRAND_NAME } from "@dub/utils";
import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
} from "@react-email/components";
import { Footer } from "../components/footer";

export default function ProgramImported({
  email = "panic@thedis.co",
  provider = "Rewardful",
  workspace = {
    slug: "acme",
  },
  program = {
    name: "Cal",
  },
  importId = "1K1QFYS3W9CJTEJ325SQKWCHF",
}: {
  email: string;
  provider:
    | "Rewardful"
    | "Tolt"
    | "PartnerStack"
    | "FirstPromoter"
    | "Tapfiliate"
    | "Lemon Squeezy";
  workspace: {
    slug: string;
  };
  program: {
    name: string;
  };
  importId?: string;
}) {
  return (
    <Html>
      <Head />
      <Preview>Your {provider} campaign has been imported</Preview>
      <Tailwind>
        <Body className="mx-auto my-auto bg-white font-sans">
          <Container className="mx-auto my-10 max-w-[600px] rounded border border-solid border-neutral-200 px-10 py-5">
            <Section className="mb-8 mt-6">
              <Img src={DUB_WORDMARK} height="32" alt={BRAND_NAME} />
            </Section>
            <Heading className="mx-0 my-7 p-0 text-lg font-medium text-black">
              Your {provider} campaign has been imported
            </Heading>
            <Text className="text-sm leading-6 text-black">
              We have successfully imported your {provider} campaign{" "}
              <Link
                href={`${BRAND_APP_URL}/${workspace.slug}/program/partners`}
                className="font-medium text-blue-600 no-underline"
              >
                {program.name}↗
              </Link>{" "}
              into {BRAND_NAME}.
            </Text>

            {importId && (
              <Text className="mt-4 text-sm leading-6 text-black">
                You can{" "}
                <Link
                  href={`${BRAND_APP_URL}/api/workspaces/${workspace.slug}/import/${importId}/download`}
                  className="font-medium text-blue-600 no-underline"
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                >
                  download the import logs here ↗
                </Link>
                .
              </Text>
            )}

            <Footer email={email} />
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
