import {
  capitalize,
  BRAND_APP_URL,
  BRAND_DOMAIN,
  BRAND_NAME,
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

export default function Trial3DaysRemainingEmail({
  name = "Dave",
  plan = "business",
  workspaceSlug = "acme",
}: TrialMarketingEmailProps) {
  const dashboardUrlPrefix = `${BRAND_APP_URL}/${workspaceSlug}`;
  return (
    <Html>
      <Head />
      <Preview>
        Don't forget to review your selected plan and billing details.
      </Preview>
      <Body style={bodyStyle}>
        <Text style={pStyle}>Hi {name ? name.split(" ")[0] : "there"},</Text>

        <Text style={pStyle}>
          How are things going on your end? You have 3 days left in your {BRAND_NAME}{" "}
          {capitalize(plan)} trial, so I wanted to reach out before your trial
          ends to make sure you have everything you need.
        </Text>

        <Text style={pStyle}>
          If something is blocking you, just reply to this email and we'd be
          happy to help you out.
        </Text>

        <Text style={pStyle}>
          If {BRAND_NAME} is indeed a perfect fit (and I really hope it is!), please
          double-check your{" "}
          <Link
            href={`${dashboardUrlPrefix}/settings/billing#payment-methods`}
            style={linkStyle}
          >
            billing details
          </Link>{" "}
          to ensure you have the right card on file, so your plan can be
          activated with no issues.
        </Text>

        <Text style={pStyle}>
          Always here if you have any questions or feedback!
        </Text>

        <Text style={{ ...pStyle, marginBottom: 0 }}>
          Best,
          <br />
          Steven – Founder,{" "}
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
