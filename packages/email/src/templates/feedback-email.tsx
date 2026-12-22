import { DUB_WORDMARK, BRAND_NAME } from "@dub/utils";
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

export default function FeedbackEmail({
  email = "panic@thedis.co",
  feedback = `I love ${BRAND_NAME}!`,
}: {
  email: string;
  feedback: string;
}) {
  return (
    <Html>
      <Head />
      <Preview>New Feedback Received</Preview>
      <Tailwind>
        <Body className="mx-auto my-auto bg-white font-sans">
          <Container className="mx-auto my-10 max-w-[600px] rounded border border-solid border-neutral-200 px-10 py-5">
            <Section className="mt-8">
              <Img src={DUB_WORDMARK} height="32" alt={BRAND_NAME} />
            </Section>
            <Heading className="mx-0 my-7 p-0 text-lg font-medium text-black">
              New Feedback Received
            </Heading>
            <Text className="text-sm leading-6 text-black">
              New feedback from <span className="font-semibold">{email}</span>
            </Text>
            <Text className="text-sm leading-6 text-black">{feedback}</Text>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
