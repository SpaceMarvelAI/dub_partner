import { LEGAL } from "@/lib/legal/config";
import { LegalPage } from "@/lib/legal/legal-page";

export const metadata = { title: "Grievance Officer (DRAFT)" };

export default function GrievancePage() {
  return (
    <LegalPage title="Grievance Officer">
      <p>
        In accordance with the Digital Personal Data Protection Act, 2023 and
        its Rules, complaints about the processing of your personal data may be
        sent to our Grievance Officer.
      </p>
      <ul>
        <li>Name: {LEGAL.grievanceOfficerName}</li>
        <li>Email: {LEGAL.grievanceOfficerEmail}</li>
        <li>Postal address: {LEGAL.address}</li>
      </ul>
      <p>
        You can also use the{" "}
        <a href="/legal/data-request" className="underline">
          data request form
        </a>
        . We will acknowledge your complaint promptly and resolve it within 90
        days. [OFFICER NAME AND EMAIL ARE PLACEHOLDERS UNTIL A PERSON IS
        APPOINTED.]
      </p>
    </LegalPage>
  );
}
