import { LEGAL } from "@/lib/legal/config";
import { LegalPage } from "@/lib/legal/legal-page";

export const metadata = { title: "Terms of Service (DRAFT)" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <h2>1. Agreement</h2>
      <p>
        These terms govern your use of {LEGAL.brand} (the &quot;Service&quot;)
        provided by {LEGAL.company}, {LEGAL.address} (&quot;we&quot;). By
        creating an account or using the Service you agree to them. If you use
        the Service for an organisation, you confirm you can bind it.
      </p>
      <h2>2. Accounts</h2>
      <p>
        You are responsible for your account credentials and all activity under
        your account. Provide accurate information and keep it current.
      </p>
      <h2>3. The Service</h2>
      <p>
        The Service lets you create and manage short links, measure clicks and
        conversions, and run partner and affiliate programs. We may change or
        discontinue features with reasonable notice.
      </p>
      <h2>4. Your content and data</h2>
      <p>
        You retain ownership of your content, links and customer data. You grant
        us the licence needed to host, process and display it to provide the
        Service. You are responsible for having a lawful basis and giving any
        required notices for personal data you submit or collect through the
        Service. Where we process personal data on your behalf, our{" "}
        <a href="/legal/dpa" className="underline">
          Data Processing Addendum
        </a>{" "}
        applies.
      </p>
      <h2>5. Acceptable use</h2>
      <p>
        You must comply with our{" "}
        <a href="/legal/acceptable-use" className="underline">
          Acceptable Use Policy
        </a>
        .
      </p>
      <h2>6. Fees and payments</h2>
      <p>
        [PRICING, BILLING, TAXES (GST), REFUND AND PARTNER PAYOUT TERMS - TO BE
        COMPLETED BY COUNSEL AND FINANCE.]
      </p>
      <h2>7. Suspension and termination</h2>
      <p>
        We may suspend or terminate access for breach of these terms or the
        Acceptable Use Policy, or where required by law. You may close your
        account at any time from account settings.
      </p>
      <h2>8. Disclaimers and liability</h2>
      <p>
        [WARRANTY DISCLAIMER AND LIMITATION OF LIABILITY - TO BE DRAFTED BY
        COUNSEL.]
      </p>
      <h2>9. Governing law and disputes</h2>
      <p>
        [GOVERNING LAW (INDIA), JURISDICTION AND DISPUTE RESOLUTION - TO BE
        CONFIRMED BY COUNSEL.]
      </p>
      <h2>10. Contact</h2>
      <p>{LEGAL.privacyEmail}</p>
    </LegalPage>
  );
}
