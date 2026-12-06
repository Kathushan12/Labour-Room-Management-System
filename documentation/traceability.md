# Traceability matrix

SRS v1.0 (submitted 12 November 2026) → where it is built → how it is tested → result.
Checked on 6 December 2026 against branch `thilan/final-audit`.

Test codes:

- **U** API unit test, `apps/api/tests/unit/<file>`
- **I** API integration test on a real database, `apps/api/tests/integration/api-flow.test.ts`
- **W** web component or unit test, `apps/web/test/<file>`
- **M** manual check in the browser on a test copy of the database, desktop (1366 px) and phone (390 px) widths
- **L** load test against the test database, `apps/api/tests/load/load-test.mjs`

Result: **Pass**, **Partial** (works, with a stated limit) or **Open** (not done yet).

## UR-1 Accounts and access

| Req   | Requirement                                                                    | Built in                                                                     | Tested by                                                  | Result |
| ----- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- | ---------------------------------------------------------- | ------ |
| 1.1   | Login with staff username and password                                         | `api/controllers/auth.controller.ts`                                         | I login cases; M                                           | Pass   |
| 1.2   | Passwords hashed (Argon2id)                                                    | `api/common/crypto/password.service.ts`                                      | U `account-lockout`, `user.service`                        | Pass   |
| 1.3   | Minimum password length 15                                                     | `shared/constants` `PASSWORD_MIN_LENGTH`                                     | U `user.service`; M change password                        | Pass   |
| 1.4   | Lock 15 min after 5 failed logins                                              | `api/services/account-lockout.service.ts`                                    | U `account-lockout`                                        | Pass   |
| 1.5   | Session ends after 12 h, 60 min idle                                           | `api/services/session.service.ts`, `web/services/auth-session.ts`            | U `session.service` (clock moved forward)                  | Pass   |
| 1.6   | Admin creates, edits, deactivates, reactivates staff; temporary password shown | `api/modules/users`                                                          | U `user.service`; M                                        | Pass   |
| 1.7   | Clinical edits only for assigned patients                                      | `api/modules/admissions/patient-authorization.service.ts`                    | U `patient-authorization`, `patient-assignment.service`; I | Pass   |
| 1.8   | Doctor emergency access with reason, audited                                   | `api/modules/clinical-care/emergency-override.service.ts`                    | U `emergency-override.service`                             | Pass   |
| 1.9   | Deactivated account signed out on all devices within 5 s                       | `disconnectUserSessions` in `api/modules/realtime/realtime.server.ts`        | U `user.service`, `auth-logout`; M                         | Pass   |
| 1.10  | Admin cannot see PII or change clinical records                                | route role guards; `api/modules/audit/audit.service.ts` hides clinical notes | I admin refused clinical routes; U `audit.service`         | Pass   |
| 1.11  | No self-registration                                                           | no sign-up route (see `API_REFERENCE.md`)                                    | I; M                                                       | Pass   |
| SEC-6 | 15 min access token, refresh token in HttpOnly cookie                          | `api/controllers/auth.controller.ts`                                         | I CSRF on refresh; M                                       | Pass   |

## UR-2 Beds

| Req | Requirement                                               | Built in                                                                                                | Tested by                       | Result                 |
| --- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------- | ---------------------- |
| 2.1 | Admin adds beds with a unique code                        | `api/modules/beds/bed.service.ts`                                                                       | U `bed.service`                 | Pass                   |
| 2.2 | One status: AVAILABLE, OCCUPIED, CLEANING, OUT_OF_SERVICE | `beds.status` (enum `lrms_bed_status`), `BedStatus` in `shared/enums`, see `architecture.md` decision 3 | U `bed.service`, `ward.service` | Pass                   |
| 2.3 | Admin sets and restores OUT_OF_SERVICE                    | `bed.service.ts`                                                                                        | U `bed.service`                 | Pass                   |
| 2.4 | Occupied bed cannot go out of service or be removed       | `bed.service.ts`                                                                                        | U `bed.service`                 | Pass                   |
| 2.5 | Nurse changes CLEANING to AVAILABLE                       | `bed.service.ts` cleaning start/complete                                                                | U `bed.service`; M              | Pass                   |
| 2.6 | Board shows total, functioning, occupied, available       | `api/modules/wards/ward.service.ts` bed board                                                           | U `ward.service`; M             | Pass                   |
| 2.7 | Bed changes reach open boards within 2 s                  | `bed:updated` socket event                                                                              | M (two browsers)                | Pass (not load tested) |

## UR-3 Admission and triage

| Req  | Requirement                                                    | Built in                                          | Tested by                                   | Result |
| ---- | -------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------- | ------ |
| 3.1  | Ref ID `LR-YYMM-NNNN`                                          | `admission.service.ts`, database check constraint | U `admission.service`                       | Pass   |
| 3.2  | Only pathway, gestation, risk flags, bed, doctor required      | `RapidTriageDialog.tsx`, request schema           | U `request-schemas`; M                      | Pass   |
| 3.3  | Pathways NORMAL_DELIVERY, PLANNED_CESAREAN, OBSERVATION_20PLUS | `shared/enums` `AdmissionCategory`                | U `request-schemas`                         | Pass   |
| 3.4  | Risk flags or NONE                                             | `reference-data.seed.ts`, `admission.service.ts`  | U `admission-risk-flags`                    | Pass   |
| 3.5  | Name, NIC, phone optional                                      | admission schema                                  | U `admission.service`; M                    | Pass   |
| 3.6  | PII encrypted AES-256-GCM, new IV per value                    | `api/common/crypto`                               | U `key-manager`, `patient.service`          | Pass   |
| 3.7  | HMAC-SHA256 NIC index                                          | `blind-index.service.ts`                          | U `patient.service`                         | Pass   |
| 3.8  | Gestation 20–44 weeks                                          | schema and database check                         | U `request-schemas`, `admission.service`    | Pass   |
| 3.9  | Risk flags on the ward board                                   | `ward.service.ts`, bed board UI                   | U `ward.service`; M                         | Pass   |
| 3.10 | Admission and bed OCCUPIED in one locked transaction           | `admission.service.ts` (`pessimistic_write`)      | U `admission.service`; M parallel save test | Pass   |
| 3.11 | Bed taken meanwhile: keep form, show free beds                 | `admission.service.ts`, `RapidTriageDialog.tsx`   | U `admission.service`; M                    | Pass   |
| 3.12 | No PII on ward board or reports                                | `ward.service.ts`, `report-export.service.ts`     | U `ward.service`, `report-export.service`   | Pass   |

## UR-4 Care team

| Req | Requirement                                     | Built in                        | Tested by                                   | Result |
| --- | ----------------------------------------------- | ------------------------------- | ------------------------------------------- | ------ |
| 4.1 | One attending doctor and at least one nurse     | `patient-assignment.service.ts` | U `patient-assignment.service`              | Pass   |
| 4.2 | Nurse or doctor can reassign                    | `patient-assignment.service.ts` | U `patient-assignment.service`; M           | Pass   |
| 4.3 | Only active accounts with the right role listed | `ward-staff.service.ts`         | U `ward-staff.service`                      | Pass   |
| 4.4 | Doctor sees "My patients"                       | doctor dashboard                | I (list equals the doctor's assignments); M | Pass   |

## UR-5 Observations

| Req | Requirement                                                                                                                              | Built in                                                | Tested by                                                                            | Result |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------ | ------ |
| 5.1 | BP, pulse, glucose, FHR, amniotic fluid                                                                                                  | `clinical-observation.service.ts`                       | U `clinical-observation.service`; M                                                  | Pass   |
| 5.2 | At least one value per entry                                                                                                             | schema                                                  | U `request-schemas`                                                                  | Pass   |
| 5.3 | Reject impossible values                                                                                                                 | `shared/constants` limits                               | U `request-schemas`, `postpartum-maternal-schema`                                    | Pass   |
| 5.4 | Highlight abnormal values; glucose by the ward's range (App. C item 2, CR-04)                                                            | `observation-highlights.ts`, ward settings              | U `observation-highlights`, `ward.service`, W `WardObservationSettingsCard`          | Pass   |
| 5.5 | Never auto-escalate from observations                                                                                                    | `clinical-observation.service.ts`                       | U `observation-highlights`, `clinical-observation.service`                           | Pass   |
| 5.6 | Observations immutable; corrections are linked entries                                                                                   | amendments, database rule                               | U `clinical-observation.service`                                                     | Pass   |
| 5.7 | Latest first                                                                                                                             | `clinical-observation.service.ts`                       | U; M                                                                                 | Pass   |
| 5.8 | "Observation due" after 30 min without FHR; ward intervals per care plan, per vital sign and for the second stage (App. C item 3, CR-05) | `observation-due.ts`, `clinical-observation.service.ts` | U `observation-due`, `clinical-observation.service`, W `WardObservationSettingsCard` | Pass   |

## UR-6 Escalation

| Req | Requirement                                       | Built in                                           | Tested by                          | Result |
| --- | ------------------------------------------------- | -------------------------------------------------- | ---------------------------------- | ------ |
| 6.1 | Care plan states                                  | `care-plan-state.service.ts`                       | U `clinical-care-plan.service`     | Pass   |
| 6.2 | One action plus one confirmation                  | `EscalationCreateDialog.tsx`                       | W `EscalationCreateDialog`; M      | Pass   |
| 6.3 | Reason required                                   | schema, database check                             | W; U `clinical-escalation.service` | Pass   |
| 6.4 | Plan, reason, user, time and alert saved together | `clinical-escalation.service.ts` (one transaction) | U `clinical-escalation.service`    | Pass   |
| 6.5 | Cannot escalate twice; show current alert         | `ALREADY_ESCALATED`                                | U; I; W                            | Pass   |
| 6.6 | Only a doctor reverses, with reason               | `clinical-escalation.service.ts` reverse           | U `clinical-escalation.service`    | Pass   |

## UR-7 Doctor alerts

| Req  | Requirement                                            | Built in                                                          | Tested by                                                      | Result                       |
| ---- | ------------------------------------------------------ | ----------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------- |
| 7.1  | Alert saved DISPATCHED before sending                  | `clinical-escalation.service.ts`                                  | U; I                                                           | Pass                         |
| 7.2  | Sent only to the attending doctor                      | private socket room per user; `notification-recipient.service.ts` | U `notification-recipient.service`, `escalation-alert.service` | Pass                         |
| 7.3  | Doctor device sends receipt: DELIVERED                 | `escalation-alert.service.ts`, `DoctorAlertOverlay.tsx`           | U `escalation-alert.service`; M                                | Pass                         |
| 7.4  | Full-screen alert with Ref ID, bed, risk flags, reason | `DoctorAlertOverlay.tsx`                                          | W `DoctorAlertOverlay`; M                                      | Pass                         |
| 7.5  | One-tap Acknowledge                                    | `DoctorAlertOverlay.tsx`, acknowledge route                       | I; U; W `DoctorAlertOverlay`                                   | Pass                         |
| 7.6  | Resend every 15 s and on reconnect                     | `escalation-alert.service.ts`                                     | U `escalation-alert.service`                                   | Pass                         |
| 7.7  | Timed out: "call doctor" with phone                    | `escalation-alert.service.ts`, `BedAlertStatus.tsx`               | U; M                                                           | Pass                         |
| 7.8  | Admin sets timeout 30–600 s                            | `AlertTimeoutCard.tsx`, ward update                               | U `ward.service`                                               | Pass                         |
| 7.9  | State visible to nurse and board within 2 s            | `alert:state` event                                               | M                                                              | Pass (not load tested)       |
| 7.10 | Alert records immutable, forward-only                  | database rule, service checks                                     | U `escalation-alert.service`                                   | Pass                         |
| —    | Phone alert when the doctor's phone is locked          | Web Push                                                          | U `web-push.service`                                           | Partial: needs HTTPS hosting |

## UR-8 Delivery, discharge, turnover

| Req | Requirement                                          | Built in                                                                                 | Tested by                                                                                                             | Result |
| --- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------ |
| 8.1 | Delivery mode and time; plan DELIVERED               | `delivery.service.ts`                                                                    | U `delivery.service`; M                                                                                               | Pass   |
| 8.2 | Discharge destination                                | discharge schema                                                                         | U `delivery.service`                                                                                                  | Pass   |
| 8.3 | Discharge closes admission, bed to CLEANING          | `delivery.service.ts`                                                                    | U `delivery.service`; M                                                                                               | Pass   |
| 8.4 | Closed admissions read-only; doctor corrections only | services across modules; observation entry and escalation buttons hidden after discharge | U `closed-admission-guards`, `clinical-care-plan.service`, `surgical-review.service`; W `ClinicalObservationPanel`; M | Pass   |

## UR-9 Reports and audit

| Req | Requirement                              | Built in                          | Tested by                                                   | Result                                                                       |
| --- | ---------------------------------------- | --------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 9.1 | Admissions by pathway, daily and monthly | `analytics.repository.ts`         | U `report-export.service`; M                                | Pass                                                                         |
| 9.2 | Occupancy, length of stay, cleaning time | `analytics.repository.ts`         | U `analytics-occupancy`; I; M                               | Pass                                                                         |
| 9.3 | Alert counts and times                   | `analytics.repository.ts`         | I (per-alert times); M                                      | Pass                                                                         |
| 9.4 | No names, NIC or phone in reports        | `report-export.service.ts`        | U `report-export.service`                                   | Pass                                                                         |
| 9.5 | Export PDF and CSV                       | `report-export.service.ts`        | U `report-export.service`; M (13 reports printed to A4 PDF) | Pass: PDF via the browser's print to PDF, A4, no cut tables (test report §5) |
| 9.6 | Immutable audit log                      | `audit.service.ts`, database rule | U `audit.service`; I                                        | Pass                                                                         |

## Non-functional

| Req     | Requirement                                               | Built in                                                        | Tested by                     | Result                                |
| ------- | --------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------- | ------------------------------------- |
| PER-1/3 | Alerts and boards within 2 s                              | Socket.IO                                                       | L `load-test.mjs`; M          | Pass: p95 ≤ 0.9 s (test report §4)    |
| PER-2   | 95 % of requests within 1 s, 30 users                     | —                                                               | L `load-test.mjs`             | Pass, sign-in borderline (0.6–1.06 s) |
| PER-6   | Reconnect and missed alerts within 5 s                    | `web/services/realtime.ts`, resend                              | M                             | Pass                                  |
| PER-7   | No double booking                                         | locked transaction (3.10)                                       | U; M                          | Pass                                  |
| SAF-3   | Offline banner, inputs disabled                           | `AppLayout.tsx`, `web/services/api.ts`                          | W `api` (offline refusal); M  | Pass                                  |
| SAF-4/5 | Confirmations show Ref ID and bed                         | dialogs                                                         | W `EscalationCreateDialog`; M | Pass                                  |
| SAF-6   | Status shown as symbol and text                           | status badges                                                   | W `NetworkStatusIndicator`; M | Pass                                  |
| SEC-3   | Keys only in environment                                  | `api/config/env.ts`                                             | U `env`                       | Pass                                  |
| SEC-4   | Role and patient checks on every request and socket event | middleware, `patient-authorization.service.ts`, socket handlers | U; I                          | Pass                                  |
| SEC-5   | Server-side validation                                    | zod schemas                                                     | U `request-schemas`           | Pass                                  |
| SEC-7   | No PII or tokens in logs                                  | logger redaction                                                | M (log review)                | Pass                                  |
| SEC-8   | No stack traces to users                                  | `error-handler.ts`                                              | U `error-handler`; M          | Pass                                  |
| —       | Privacy notice on login                                   | `PrivacyNoticePage.tsx`                                         | M                             | Pass                                  |
| —       | Help on each screen                                       | `HelpButton` in the top bar                                     | M                             | Pass                                  |
| DEP-5   | API documentation (Postman in SRS)                        | `documentation/api/openapi.json` (imports into Postman)         | U `openapi-spec`              | Pass                                  |
| SEC-9   | Dependencies kept up to date                              | vite 8, vitest 5, zod 4; `pnpm audit` clean                     | `pnpm audit`                  | Pass                                  |
| —       | Backup and tested restore                                 | `scripts/db-backup.ps1`, `scripts/db-restore.ps1`               | restore drill, 6 Dec 2026     | Pass                                  |
| DEP-4   | Service tests about 70 %                                  | `apps/api/tests`                                                | coverage 82.9 % lines         | Pass                                  |
