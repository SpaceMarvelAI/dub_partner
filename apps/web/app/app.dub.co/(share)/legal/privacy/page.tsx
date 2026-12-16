import { LEGAL } from "@/lib/legal/config";
import { LegalPage } from "@/lib/legal/legal-page";

export const metadata = { title: "Privacy Notice (DRAFT)" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Notice (Digital Personal Data Protection Act, 2023)">
      <p>
        {LEGAL.company} (&quot;we&quot;) is the Data Fiduciary for the personal
        data described below, except where we process data for a customer, in
        which case we act as that customer&apos;s processor (see the{" "}
        <a href="/legal/dpa" className="underline">
          DPA
        </a>
        ).
      </p>

      <h2>1. Whose data and what we collect</h2>
      <p>
        <strong>Account holders and partners.</strong> Name, email, profile
        image, login and session data, workspace and partner membership, payout
        and tax details you provide, and messages sent through the Service.
      </p>
      <p>
        <strong>
          People who click a link, including people who never sign up with us.
        </strong>{" "}
        When someone opens a short link we record a click event: timestamp,
        link, user agent (browser, device, operating system), referrer, and an
        IP address and approximate location (country, city) derived from it.
        Where the visitor&apos;s IP address cannot be determined at our edge,
        placeholder values may be recorded instead. If a link is attached to a
        conversion program we may also record an identifier set in a cookie to
        attribute later sign-ups or sales.
      </p>
      <p>
        <strong>Customers of our customers.</strong> Lead and sale events a
        customer sends us (for example email, name, amount) and API request logs
        that may include such fields.
      </p>
      <p>
        <strong>Security and audit logs.</strong> Actions taken in the product,
        with the actor&apos;s IP address and user agent.
      </p>

      <h2>2. Why we process it</h2>
      <ul>
        <li>To provide the Service: redirect links, report analytics, attribute conversions, pay partners.</li>
        <li>To detect abuse, fraud and security incidents, and enforce the Acceptable Use Policy.</li>
        <li>To meet legal obligations, including log retention and record keeping.</li>
        <li>To communicate with you about your account.</li>
      </ul>
      <p>
        Account data is processed on your consent or for the purpose you gave it.
        [LAWFUL BASIS FOR LOGGING CLICKS OF NON-USERS - COUNSEL TO CONFIRM
        UNDER SECTIONS 4 AND 7; SEE docs/data-residency.md SECTION 4.]
      </p>

      <h2>3. Where it is stored</h2>
      <p>
        Our application and primary database are hosted on AWS in Mumbai
        (ap-south-1), India. Some sub-processors hold data outside India:
        click, lead, sale, audit and API-log events are stored in Tinybird
        [REGION - US EAST, TO BE CONFIRMED]; background jobs and caches run on
        Upstash [REGION - TO BE CONFIRMED]; email delivery uses [EMAIL
        PROVIDER - TO BE CONFIRMED]. Transfers outside India are not currently
        restricted by the Central Government; we will update this notice if
        that changes.
      </p>

      <h2>4. How long we keep it</h2>
      <ul>
        <li>Click, lead and sale events: [RETENTION - TO BE CONFIRMED, NOT LESS THAN 1 YEAR FOR LOGS].</li>
        <li>Audit logs: 1 year.</li>
        <li>API request logs: 90 days.</li>
        <li>Account data: until you delete your account, then removed except where law requires retention.</li>
      </ul>

      <h2>5. Who we share it with</h2>
      <p>
        Hosting and analytics sub-processors listed above; the customer whose
        link or program the data relates to; payment providers for payouts;
        authorities where legally required. We do not sell personal data.
      </p>

      <h2>6. Your rights</h2>
      <p>
        You may request access to a summary of your personal data, correction,
        erasure, grievance redressal and to nominate another person to exercise
        your rights. Account holders can export or delete their data from{" "}
        <a href="/account/settings" className="underline">
          account settings
        </a>
        ; anyone can submit a request through the{" "}
        <a href="/legal/data-request" className="underline">
          data request form
        </a>
        . We respond within [30] days; grievances are answered within 90 days.
        If unsatisfied you may complain to the Data Protection Board of India
        after exhausting our grievance process.
      </p>

      <h2>7. Contact and grievance</h2>
      <p>
        Privacy contact: {LEGAL.privacyEmail}. See the{" "}
        <a href="/legal/grievance" className="underline">
          Grievance Officer
        </a>{" "}
        page.
      </p>
    </LegalPage>
  );
}
