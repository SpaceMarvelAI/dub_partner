// DRAFT legal placeholders (DP-14). Replace via env before publishing.
// All legal text is pending review by counsel.
export const LEGAL = {
  company: process.env.NEXT_PUBLIC_LEGAL_COMPANY_NAME || "[COMPANY LEGAL NAME]",
  brand: process.env.NEXT_PUBLIC_LEGAL_BRAND_NAME || "[PRODUCT NAME]",
  address:
    process.env.NEXT_PUBLIC_LEGAL_COMPANY_ADDRESS || "[REGISTERED ADDRESS]",
  privacyEmail:
    process.env.NEXT_PUBLIC_LEGAL_PRIVACY_EMAIL || "[PRIVACY CONTACT EMAIL]",
  grievanceOfficerName:
    process.env.NEXT_PUBLIC_LEGAL_GRIEVANCE_OFFICER_NAME ||
    "[GRIEVANCE OFFICER NAME - TO BE APPOINTED]",
  grievanceOfficerEmail:
    process.env.NEXT_PUBLIC_LEGAL_GRIEVANCE_OFFICER_EMAIL ||
    "[GRIEVANCE OFFICER EMAIL]",
  lastUpdated: "[DATE OF PUBLICATION]",
};
