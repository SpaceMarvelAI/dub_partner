import {
  BRAND_APP_URL,
  BRAND_NAME,
  BRAND_SHORT_DOMAIN,
  DUB_WORDMARK,
  SUPPORT_EMAIL,
} from "@dub/utils";
import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Preview,
  Section,
  Tailwind,
  Text,
} from "@react-email/components";
import { Footer } from "../components/footer";

export default function LinkQuarantined({
  email = "panic@thedis.co",
  shortLink = `${BRAND_SHORT_DOMAIN}/abc`,
  url = "https://example.com",
  threatTypes = ["SOCIAL_ENGINEERING"],
  workspaceSlug = "dub",
  supportEmail = SUPPORT_EMAIL,
}: {
  email: string;
  shortLink: string;
  url: string;
  threatTypes: string[];
  workspaceSlug: string;
  supportEmail: string;
}) {
  return (
    <Html>
      <Head />
      <Preview>Your link {shortLink} has been blocked</Preview>
      <Tailwind>
        <Body className="mx-auto my-auto bg-white font-sans">
          <Container className="mx-auto my-10 max-w-[600px] rounded border border-solid border-neutral-200 px-10 py-5">
            <Section className="mt-8">
              <Img src={DUB_WORDMARK} height="32" alt={BRAND_NAME} />
            </Section>
            <Heading className="mx-0 my-7 p-0 text-lg font-medium text-black">
              Your link has been blocked
            </Heading>
            <Text className="text-sm leading-6 text-black">
              The link <code className="text-purple-600">{shortLink}</code> in
              your workspace <strong>{workspaceSlug}</strong> points to a
              destination that Google Safe Browsing flagged (
              {threatTypes.join(", ")}):
            </Text>
            <Text className="break-all text-sm leading-6 text-neutral-600">
              {url}
            </Text>
            <Text className="text-sm leading-6 text-black">
              Visitors now see a warning page instead of being redirected.
            </Text>
            <Text className="text-sm leading-6 text-black">
              If you think this is a mistake, reply to this email or write to{" "}
              {supportEmail} with the link and we will review it and reinstate
              it if it is safe.
            </Text>
            <Footer
              email={email}
              notificationSettingsUrl={`${BRAND_APP_URL}/${workspaceSlug}/settings/notifications`}
            />
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
