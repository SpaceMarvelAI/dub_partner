import { LegalPage } from "@/lib/legal/legal-page";
import { RequestForm } from "./form";

export const metadata = { title: "Data Request (DRAFT)" };

export default function DataRequestPage() {
  return (
    <LegalPage title="Data Access, Correction and Deletion Request">
      <p>
        Use this form to ask for a copy of, correction of, or deletion of your
        personal data, or to raise a grievance. We will verify your identity
        before acting and respond within the period stated in the Privacy
        Notice. If you have an account you can also export or delete your data
        yourself in account settings.
      </p>
      <RequestForm />
    </LegalPage>
  );
}
