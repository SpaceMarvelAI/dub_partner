import { LegalPage } from "@/lib/legal/legal-page";

export const metadata = { title: "Acceptable Use Policy (DRAFT)" };

export default function AcceptableUsePage() {
  return (
    <LegalPage title="Acceptable Use Policy">
      <p>You must not use the Service to create, share or link to:</p>
      <ul>
        <li>
          Malware, phishing, scams, credential harvesting or other deceptive
          content.
        </li>
        <li>Spam, or unsolicited bulk messages.</li>
        <li>
          Content that is unlawful under Indian law or the law where you
          operate, including content that infringes intellectual property or
          privacy rights.
        </li>
        <li>
          Child sexual abuse material, content promoting violence or terrorism,
          or non-consensual intimate imagery.
        </li>
        <li>
          Links used to collect personal data without the notice and lawful
          basis required by applicable data protection law.
        </li>
      </ul>
      <p>You must also not:</p>
      <ul>
        <li>
          Probe, scan or attack the Service, or bypass rate limits or security.
        </li>
        <li>Resell access to the Service except as expressly permitted.</li>
        <li>
          Use the Service to manipulate click, lead or commission data (for
          example fraudulent partner traffic).
        </li>
      </ul>
      <h2>Enforcement</h2>
      <p>
        We may remove links, suspend or terminate accounts, withhold payouts
        tied to violations and report unlawful activity to authorities, with or
        without notice where the risk is serious. Report abuse to the contact
        on the Privacy page.
      </p>
    </LegalPage>
  );
}
