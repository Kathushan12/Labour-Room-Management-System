# Privacy and security summary

For the hospital's data protection and IT contacts. Under Sri Lanka's Personal Data Protection
Act No. 9 of 2022, health data is a special category of personal data. The hospital is the
controller; whoever hosts or maintains LRMS is a processor and needs a written agreement with the
hospital (to arrange before the pilot).

## What is stored

| Data                                                                                                                  | Where                     | Protection                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------- |
| Mother's name, NIC, phone (all optional)                                                                              | `patient_pii`             | AES-256-GCM, new IV per value; NIC also as an HMAC-SHA256 search index           |
| Clinical record (pathway, gestation, risk flags, observations, care plans, escalations, delivery, newborn, discharge) | clinical tables           | access checks on every request; never edited, only corrected with linked entries |
| Staff accounts (name, username, role, registration number, phone)                                                     | `users`, `staff_profiles` | passwords hashed with Argon2id; staff phone encrypted                            |
| Sign-in sessions                                                                                                      | `refresh_sessions`        | refresh token stored hashed; HttpOnly, Secure cookie                             |
| Audit log                                                                                                             | `audit_logs`              | cannot be changed or deleted by the application                                  |

The patient is identified on screens by the Admission Ref ID (`LR-YYMM-NNNN`) and bed. Names are
optional and shown only to the care team.

## Who can see what

| Role            | Can                                                                                                                                                | Cannot                                                                |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Nurse / midwife | admit; see and update her assigned patients; escalate; discharge; clean beds                                                                       | see patients not on her care team                                     |
| Doctor          | see and update his assigned patients; acknowledge alerts; reverse escalations; emergency access to another patient with a written reason (audited) | change closed records except permitted corrections                    |
| Administrator   | staff accounts, beds, alert timeout, de-identified reports, audit log                                                                              | see names, NIC or phone; read clinical notes; change clinical records |

## Security controls

- HTTPS in production; HSTS and other security headers (helmet); strict allowed web origin.
- Passwords at least 15 characters; lockout for 15 minutes after 5 failures; same answer for an
  unknown user and a wrong password; temporary passwords expire after 24 hours and must be changed.
- Access token 15 minutes; session ends after 60 minutes idle and 12 hours at most; deactivated
  users are signed out on every device within seconds.
- CSRF protection on cookie-based calls; server-side validation of every input.
- Logs redact passwords, tokens, cookies and personal details; users never see stack traces.
- Reports and exports contain no names, NIC or phone numbers; exports are audited.
- Secrets only in the server environment, never in the repository.

## Audit

Recorded: sign-ins and failures, lockouts, account changes, patient detail views and changes,
emergency access, care plan changes, escalations and alert states, discharges, report exports.
The administrator can search the log; clinical note text is not shown there.

## To agree with the hospital before the pilot

1. Retention period for clinical records, audit log and backups (no automatic deletion is built).
2. Privacy notice wording (a notice page is linked from the sign-in screen).
3. Breach procedure: who is told, within what time, and how.
4. How a mother's request to see or correct her data is handled.
5. Where the server and backups are located.
