# Abuse policy and response SLA

> DRAFT - pending human/legal review. Not yet published.

## Reporting
- Web form (no login): https://app.<APP_DOMAIN>/report-abuse (linked from the link inspector page).
- Email: abuse@<DOMAIN> (mailbox must be created; see "Open decisions").

## What we act on
Phishing, malware, spam, copyright infringement, and other unlawful or abusive links.

## Response SLA (proposed defaults)
- Acknowledge: within 24 hours.
- Phishing/malware: disable the link within 24 hours of a credible report.
- Other reports: decision within 5 business days.
- Repeat or severe offenders: the workspace is disabled.

## Process
Reports land in the admin queue (admin console, Abuse tab). An admin disables the
link (optionally the whole workspace) or dismisses it, always with a written reason.
Every action is recorded in the takedown audit log (actor, target, reason, time).

## Open decisions (human)
- Create the abuse@ mailbox/alias and set the real domain above.
- Confirm SLA numbers and legal wording.
- Add a footer link to this policy: the app has no public footer or legal routes yet,
  so the report form (/report-abuse) is the published entry point for now.
- Notify the reporter on resolution (not implemented; reporter email is stored).
- Workspace disable from the queue sets Project.disabledAt and disables all links;
  it does not downgrade roles or email owners (use the existing admin workspace-disable tool for that).
