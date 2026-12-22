import {
  BRAND_APP_URL,
  BRAND_DOMAIN,
  BRAND_NAME,
  capitalize,
} from "@dub/utils";
import { Body, Head, Html, Link, Preview, Text } from "@react-email/components";
import { type TrialMarketingEmailProps } from "../../types";
import {
  bodyStyle,
  footerLinkStyle,
  footerStyle,
  linkStyle,
  pStyle,
} from "./styles-constants";

export default function Trial7DaysRemainingEmail({
  name = "Dave",
  plan = "business",
}: TrialMarketingEmailProps) {
  return (
    <Html>
      <Head />
      <Preview>
        Here are some resources to help you get the most out of your{" "}
        {BRAND_NAME} trial.
      </Preview>
      <Body style={bodyStyle}>
        <Text style={pStyle}>Hi {name ? name.split(" ")[0] : "there"},</Text>

        <Text style={pStyle}>
          We're officially halfway through your {BRAND_NAME} {capitalize(plan)}{" "}
          trial, so I wanted to check in here and see if you need any help – do
          you have any questions or blockers?
        </Text>

        <Text style={pStyle}>
          If you haven't already, please check out our{" "}
          <Link href={`https://${BRAND_DOMAIN}/help`} style={linkStyle}>
            help center
          </Link>{" "}
          and{" "}
          <Link href={`https://${BRAND_DOMAIN}/docs`} style={linkStyle}>
            documentation
          </Link>{" "}
          to learn more about {BRAND_NAME} and our various use cases.
        </Text>

        <Text style={pStyle}>
          Excited to see how you plan to use {BRAND_NAME}! Thank you for giving
          us a chance 🙏
        </Text>

        <Text style={{ ...pStyle, marginBottom: 0 }}>
          Best,
          <br />
          The team at{" "}
          <Link href={`https://${BRAND_DOMAIN}`} style={linkStyle}>
            {BRAND_NAME}
          </Link>
        </Text>

        <Text style={footerStyle}>
          If you&apos;d like me to stop sending you emails, please{" "}
          <Link
            href={`${BRAND_APP_URL}/account/settings`}
            style={footerLinkStyle}
          >
            click here
          </Link>
        </Text>
      </Body>
    </Html>
  );
}
