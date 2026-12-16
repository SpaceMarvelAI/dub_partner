import { LEGAL } from "@/lib/legal/config";
import { LegalPage } from "@/lib/legal/legal-page";

export const metadata = { title: "Data Processing Addendum (DRAFT)" };

export default function DpaPage() {
  return (
    <LegalPage title="Data Processing Addendum">
      <p>
        This addendum applies when {LEGAL.company} (&quot;Processor&quot;)
        processes personal data on behalf of a customer (&quot;Fiduciary&quot;
        under the Digital Personal Data Protection Act, 2023 and its Rules,
        together &quot;DPDP&quot;; &quot;Controller&quot; where GDPR applies).
      </p>
      <h2>1. Scope</h2>
      <p>
        Subject matter: providing the Service. Data: link click events, lead and
        sale events, customer and partner contact details submitted by the
        customer. Duration: the term of the agreement plus any retention
        period below.
      </p>
      <h2>2. Processor obligations</h2>
      <ul>
        <li>Process only on documented instructions from the customer.</li>
        <li>Ensure personnel are bound by confidentiality.</li>
        <li>
          Maintain reasonable security safeguards, including encryption in
          transit, access control and logging.
        </li>
        <li>
          Notify the customer of a personal data breach without undue delay.
        </li>
        <li>
          Assist with data principal requests (access, correction, erasure) and
          with grievance redressal.
        </li>
        <li>
          On termination, delete or return personal data, subject to retention
          required by law.
        </li>
        <li>Make available information needed to demonstrate compliance.</li>
      </ul>
      <h2>3. Sub-processors</h2>
      <p>
        The customer authorises our use of sub-processors. Current list and
        hosting locations: [SUB-PROCESSOR LIST - AWS (ap-south-1), Tinybird,
        Upstash, EMAIL PROVIDER - TO BE CONFIRMED AGAINST PRODUCTION
        CONFIGURATION AND docs/data-residency.md]. We will give notice of
        changes.
      </p>
      <h2>4. Cross-border transfers</h2>
      <p>
        Some sub-processors store data outside India. See the Privacy Notice
        for details.
      </p>
      <h2>5. Signature</h2>
      <p>
        [SIGNATURE BLOCK, ANNEX OF TECHNICAL AND ORGANISATIONAL MEASURES AND
        GDPR TRANSFER CLAUSES, IF NEEDED - TO BE PREPARED BY COUNSEL.]
      </p>
    </LegalPage>
  );
}
