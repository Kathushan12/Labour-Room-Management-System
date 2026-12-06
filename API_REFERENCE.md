# LRMS API reference

147 endpoints.

Base URL: `/api/v1` (for example `http://localhost:4000/api/v1`). Every reply is JSON shaped as
`{ success, data | error: { code, message, details? }, timestamp }`. Times are UTC ISO-8601.

Authentication: `POST /auth/login` returns a short-lived access token; send it as
`Authorization: Bearer <token>`. The refresh token lives in an HttpOnly cookie; `/auth/refresh` and
`/auth/logout` also need the `X-CSRF-Token` header holding the `lrms_csrf` cookie value.
Errors use HTTP 400 (validation), 401 (not signed in), 403 (role, permission or patient not assigned),
404, 409 (conflict, for example `ALREADY_ESCALATED`) and 423 (account locked).

Realtime: Socket.IO on the same origin (`/socket.io`) authenticated with the access token; clients join
admission and ward rooms and receive alert, notification and bed-board events.

"Access" lists the role and permission checks on each route. The permission each role holds is defined in
`packages/shared/src/constants/index.ts` (`ROLE_PERMISSIONS`). Patient routes additionally check that the
caller is assigned to the patient (or holds emergency access).

## Health

| Method | Path            | Access |
| ------ | --------------- | ------ |
| GET    | `/health/live`  | public |
| GET    | `/health/ready` | public |

## Authentication

| Method | Path                    | Access                      |
| ------ | ----------------------- | --------------------------- |
| POST   | `/auth/login`           | public (rate limited)       |
| POST   | `/auth/refresh`         | refresh cookie, CSRF header |
| POST   | `/auth/logout`          | refresh cookie, CSRF header |
| GET    | `/auth/me`              | signed in                   |
| POST   | `/auth/change-password` | signed in                   |

## Staff accounts (admin)

All routes here: administrator only.

| Method | Path                            | Access                           |
| ------ | ------------------------------- | -------------------------------- |
| GET    | `/users`                        | USERS_VIEW                       |
| GET    | `/users/:id`                    | USERS_VIEW                       |
| POST   | `/users`                        | USERS_CREATE                     |
| PATCH  | `/users/:id`                    | USERS_UPDATE                     |
| PATCH  | `/users/:id/status`             | USERS_ACTIVATE, USERS_DEACTIVATE |
| PATCH  | `/users/:id/role`               | USERS_MANAGE_ROLES               |
| POST   | `/users/:id/reissue-credential` | USERS_RESET_CREDENTIAL           |

## Patients

All routes here need a signed-in user.

| Method | Path                       | Access                |
| ------ | -------------------------- | --------------------- |
| POST   | `/patients/lookup`         | PATIENTS_VIEW_PII     |
| GET    | `/patients/:id`            | PATIENTS_VIEW         |
| GET    | `/patients/:id/admissions` | PATIENTS_VIEW         |
| GET    | `/patients/:id/pii`        | PATIENTS_VIEW_PII     |
| PATCH  | `/patients/:id/pii`        | ADMISSIONS_UPDATE_PII |

## Analytics and reports

All routes here need a signed-in user.

| Method | Path                                    | Access                    |
| ------ | --------------------------------------- | ------------------------- |
| GET    | `/analytics/overview`                   | ANALYTICS_VIEW            |
| GET    | `/analytics/admissions`                 | ANALYTICS_ADMISSIONS_VIEW |
| GET    | `/analytics/deliveries`                 | ANALYTICS_DELIVERIES_VIEW |
| GET    | `/analytics/newborns`                   | ANALYTICS_DELIVERIES_VIEW |
| GET    | `/analytics/beds`                       | ANALYTICS_BEDS_VIEW       |
| GET    | `/analytics/alos`                       | ANALYTICS_ALOS_VIEW       |
| GET    | `/analytics/staffing`                   | ANALYTICS_STAFFING_VIEW   |
| GET    | `/analytics/clinical-alerts`            | ANALYTICS_ALERTS_VIEW     |
| GET    | `/analytics/system-health`              | ANALYTICS_VIEW            |
| GET    | `/analytics/reports`                    | ANALYTICS_VIEW            |
| GET    | `/analytics/reports/:reportType/export` | ANALYTICS_EXPORT          |
| GET    | `/analytics/export`                     | ANALYTICS_EXPORT          |

## Audit log (admin)

All routes here: administrator only.

| Method | Path          | Access                  |
| ------ | ------------- | ----------------------- |
| GET    | `/audit-logs` | REPORTS_VIEW_AUDIT_LOGS |

## Notifications

All routes here need a signed-in user.

| Method | Path                          | Access                  |
| ------ | ----------------------------- | ----------------------- |
| GET    | `/notifications`              | NOTIFICATIONS_VIEW      |
| GET    | `/notifications/unread-count` | NOTIFICATIONS_VIEW      |
| GET    | `/notifications/:id`          | NOTIFICATIONS_VIEW      |
| PATCH  | `/notifications/:id/read`     | NOTIFICATIONS_MARK_READ |
| POST   | `/notifications/:id/read`     | NOTIFICATIONS_MARK_READ |
| POST   | `/notifications/read-all`     | NOTIFICATIONS_MARK_READ |

## Phone push

All routes here need a signed-in user.

| Method | Path                     | Access      |
| ------ | ------------------------ | ----------- |
| GET    | `/push/vapid-public-key` | signed in   |
| POST   | `/push/subscriptions`    | CSRF header |
| DELETE | `/push/subscriptions`    | CSRF header |

## Admissions

All routes here need a signed-in user.

| Method | Path                                           | Access                                                            |
| ------ | ---------------------------------------------- | ----------------------------------------------------------------- |
| GET    | `/admissions/unassigned`                       | PATIENT_STAFF_VIEW                                                |
| GET    | `/admissions/risk-flags`                       | ADMISSIONS_VIEW or ADMISSIONS_CREATE or REPORTS_VIEW_DEIDENTIFIED |
| POST   | `/admissions/triage`                           | ADMISSIONS_CREATE                                                 |
| GET    | `/admissions`                                  | ADMISSIONS_VIEW or REPORTS_VIEW_DEIDENTIFIED                      |
| GET    | `/admissions/:id`                              | ADMISSIONS_VIEW                                                   |
| PATCH  | `/admissions/:id/risk-flags`                   | ADMISSIONS_TOGGLE_RISK_FLAGS                                      |
| POST   | `/admissions/:id/bed-allocation`               | BEDS_ALLOCATE                                                     |
| GET    | `/admissions/:id/bed-history`                  | BEDS_VIEW                                                         |
| GET    | `/admissions/:admissionId/staff`               | PATIENT_STAFF_VIEW                                                |
| POST   | `/admissions/:admissionId/staff`               | ASSIGNMENTS_CREATE                                                |
| POST   | `/admissions/:admissionId/staff/transfer`      | ASSIGNMENTS_REASSIGN                                              |
| DELETE | `/admissions/:admissionId/staff/:assignmentId` | ASSIGNMENTS_REASSIGN                                              |

## Wards

| Method | Path                     | Access       |
| ------ | ------------------------ | ------------ |
| GET    | `/wards`                 | WARDS_VIEW   |
| POST   | `/wards`                 | WARDS_MANAGE |
| GET    | `/wards/:id`             | WARDS_VIEW   |
| PATCH  | `/wards/:id`             | WARDS_MANAGE |
| GET    | `/wards/:id/bed-board`   | BEDS_VIEW    |
| GET    | `/wards/:wardId/on-duty` | SHIFTS_VIEW  |

`PATCH /wards/:id` also takes `glucoseHighlightLowMmolL` and `glucoseHighlightHighMmolL` (0.5–50,
one decimal place, `null` to switch a limit off; the lower limit must be below the upper one).
Maternal observations then carry `GLUCOSE_LOW` or `GLUCOSE_HIGH` in `highlights`.

It also takes `observationIntervals`, which replaces the whole set: an object keyed by
`OBSERVATION_20PLUS`, `NORMAL_DELIVERY`, `PLANNED_CESAREAN` or `EMERGENCY_CESAREAN`, each
`{ "fetalHeartRateMinutes": n | null, "maternalVitalsMinutes": n | null }` (whole minutes, 5–1440).
The observation summary returns `fhrObservationDue`, `fhrObservationDueAfterMinutes`,
`maternalVitalsDue`, `maternalVitalsDueAfterMinutes` and `lastMaternalVitalsAt`.

## Ward staff

All routes here need a signed-in user.

| Method | Path                                 | Access            |
| ------ | ------------------------------------ | ----------------- |
| GET    | `/wards/:wardId/staff`               | WARD_STAFF_VIEW   |
| POST   | `/wards/:wardId/staff`               | WARD_STAFF_MANAGE |
| DELETE | `/wards/:wardId/staff/:assignmentId` | WARD_STAFF_MANAGE |

## Shifts and handover

All routes here need a signed-in user.

| Method | Path                                                               | Access                   |
| ------ | ------------------------------------------------------------------ | ------------------------ |
| GET    | `/wards/:wardId/shifts/on-duty`                                    | SHIFTS_VIEW              |
| GET    | `/wards/:wardId/shifts`                                            | SHIFTS_VIEW              |
| GET    | `/wards/:wardId/shifts/:shiftId`                                   | SHIFTS_VIEW              |
| POST   | `/wards/:wardId/shifts`                                            | SHIFTS_MANAGE            |
| PATCH  | `/wards/:wardId/shifts/:shiftId`                                   | SHIFTS_MANAGE            |
| POST   | `/wards/:wardId/shifts/:shiftId/staff`                             | SHIFT_ASSIGNMENTS_MANAGE |
| DELETE | `/wards/:wardId/shifts/:shiftId/staff/:assignmentId`               | SHIFT_ASSIGNMENTS_MANAGE |
| GET    | `/wards/:wardId/shifts/:shiftId/handovers`                         | SHIFTS_VIEW              |
| POST   | `/wards/:wardId/shifts/:shiftId/handovers`                         | HANDOVERS_CREATE         |
| PATCH  | `/wards/:wardId/shifts/:shiftId/handovers/:handoverId/acknowledge` | HANDOVERS_ACKNOWLEDGE    |

## Beds

| Method | Path                          | Access                   |
| ------ | ----------------------------- | ------------------------ |
| GET    | `/beds/ward/:wardId`          | BEDS_VIEW                |
| POST   | `/beds/ward/:wardId`          | BEDS_CONFIGURE           |
| GET    | `/beds/:id`                   | BEDS_VIEW                |
| PATCH  | `/beds/:id/maintenance`       | BEDS_MARK_OUT_OF_SERVICE |
| POST   | `/beds/:id/cleaning/start`    | BEDS_CLEANING_START      |
| POST   | `/beds/:id/cleaning/complete` | BEDS_CLEANING_COMPLETE   |
| GET    | `/beds/:id/cleaning-history`  | BEDS_VIEW                |

Each bed has one `status`: `AVAILABLE`, `OCCUPIED`, `CLEANING` or `OUT_OF_SERVICE`. The
maintenance body is `{ "outOfService": true | false, "reason"?: string }`. A bed restored to
service goes back to `CLEANING` if it was waiting for cleaning when it was taken out, otherwise
to `AVAILABLE`. Cleaning has started when `lastCleaning.status` is `IN_PROGRESS`.

## Bed allocation

| Method | Path                             | Access        |
| ------ | -------------------------------- | ------------- |
| POST   | `/bed-allocations`               | BEDS_ALLOCATE |
| POST   | `/bed-allocations/:id/transfer`  | BEDS_TRANSFER |
| POST   | `/bed-allocations/:id/release`   | BEDS_RELEASE  |
| GET    | `/bed-allocations/admission/:id` | BEDS_VIEW     |

## Patient assignments

All routes here need a signed-in user.

| Method | Path                                                    | Access               |
| ------ | ------------------------------------------------------- | -------------------- |
| GET    | `/patient-assignments/unassigned`                       | PATIENT_STAFF_VIEW   |
| GET    | `/patient-assignments/:admissionId/staff`               | PATIENT_STAFF_VIEW   |
| POST   | `/patient-assignments/:admissionId/staff`               | ASSIGNMENTS_CREATE   |
| POST   | `/patient-assignments/:admissionId/staff/transfer`      | ASSIGNMENTS_REASSIGN |
| DELETE | `/patient-assignments/:admissionId/staff/:assignmentId` | ASSIGNMENTS_REASSIGN |

## Observations and partograph

| Method | Path                                                     | Access                                                                 |
| ------ | -------------------------------------------------------- | ---------------------------------------------------------------------- |
| GET    | `/admissions/:id/observations`                           | doctor or nurse, OBSERVATIONS_VIEW                                     |
| GET    | `/admissions/:id/partograph`                             | doctor or nurse, PARTOGRAPH_VIEW                                       |
| GET    | `/admissions/:id/observations/maternal`                  | doctor or nurse, OBSERVATIONS_VIEW                                     |
| POST   | `/admissions/:id/observations/maternal`                  | doctor or nurse, OBSERVATIONS_RECORD_BP or OBSERVATIONS_RECORD_GLUCOSE |
| GET    | `/admissions/:id/observations/fetal`                     | doctor or nurse, OBSERVATIONS_VIEW                                     |
| POST   | `/admissions/:id/observations/fetal`                     | doctor or nurse, OBSERVATIONS_RECORD_FHR                               |
| GET    | `/admissions/:id/labour-assessments`                     | doctor or nurse, OBSERVATIONS_VIEW                                     |
| POST   | `/admissions/:id/labour-assessments`                     | doctor or nurse, OBSERVATIONS_RECORD_LABOUR                            |
| GET    | `/admissions/:id/contractions`                           | doctor or nurse, OBSERVATIONS_VIEW                                     |
| POST   | `/admissions/:id/contractions`                           | doctor or nurse, OBSERVATIONS_RECORD_CONTRACTION                       |
| POST   | `/admissions/:id/observations/:observationId/amend`      | doctor or nurse, OBSERVATIONS_CORRECT                                  |
| GET    | `/admissions/:id/observations/:observationId/amendments` | doctor or nurse, OBSERVATIONS_VIEW                                     |

## Care plans, escalations, emergencies, surgical reviews, emergency access

| Method | Path                                                          | Access                                           |
| ------ | ------------------------------------------------------------- | ------------------------------------------------ |
| POST   | `/admissions/:id/care-plans`                                  | doctor or nurse, CARE_PLANS_CREATE               |
| GET    | `/admissions/:id/care-plans`                                  | doctor or nurse, CARE_PLANS_VIEW                 |
| GET    | `/admissions/:id/care-plans/active`                           | doctor or nurse, CARE_PLANS_VIEW                 |
| GET    | `/admissions/:id/care-plans/:planId`                          | doctor or nurse, CARE_PLANS_VIEW                 |
| POST   | `/admissions/:id/care-plans/:planId/transition`               | doctor or nurse, CARE_PLANS_TRANSITION           |
| POST   | `/admissions/:id/care-plans/:planId/amend`                    | doctor or nurse, CARE_PLANS_CREATE               |
| POST   | `/admissions/:id/care-plans/:planId/reviews`                  | doctor or nurse, CARE_PLAN_REVIEW                |
| GET    | `/admissions/:id/care-plans/:planId/reviews`                  | doctor or nurse, CARE_PLANS_VIEW                 |
| POST   | `/admissions/:id/escalations`                                 | doctor or nurse, ESCALATIONS_CREATE              |
| GET    | `/escalations`                                                | doctor or nurse, ESCALATIONS_VIEW                |
| GET    | `/admissions/:id/escalations`                                 | doctor or nurse, ESCALATIONS_VIEW                |
| GET    | `/admissions/:id/escalations/:escalationId`                   | doctor or nurse, ESCALATIONS_VIEW                |
| POST   | `/admissions/:id/escalations/:escalationId/acknowledge`       | doctor or nurse, ESCALATIONS_ACKNOWLEDGE         |
| POST   | `/admissions/:id/escalations/:escalationId/assign`            | doctor or nurse, ESCALATIONS_ASSIGN              |
| POST   | `/admissions/:id/escalations/:escalationId/transition`        | doctor or nurse, ESCALATIONS_ACKNOWLEDGE         |
| POST   | `/admissions/:id/escalations/:escalationId/resolve`           | doctor or nurse, ESCALATIONS_RESOLVE             |
| POST   | `/admissions/:id/escalations/:escalationId/reverse`           | doctor or nurse, CARE_PLANS_TRANSITION           |
| POST   | `/admissions/:id/emergency-responses`                         | doctor or nurse, EMERGENCY_RESPONSES_INITIATE    |
| GET    | `/admissions/:id/emergency-responses`                         | doctor or nurse, EMERGENCY_RESPONSES_VIEW        |
| GET    | `/admissions/:id/emergency-responses/:responseId`             | doctor or nurse, EMERGENCY_RESPONSES_VIEW        |
| POST   | `/admissions/:id/emergency-responses/:responseId/acknowledge` | doctor or nurse, EMERGENCY_RESPONSES_ACKNOWLEDGE |
| POST   | `/admissions/:id/emergency-responses/:responseId/transition`  | doctor or nurse, EMERGENCY_RESPONSES_ACKNOWLEDGE |
| POST   | `/admissions/:id/surgical-reviews`                            | doctor or nurse, SURGICAL_REVIEWS_REQUEST        |
| GET    | `/admissions/:id/surgical-reviews`                            | doctor or nurse, SURGICAL_REVIEWS_VIEW           |
| GET    | `/admissions/:id/surgical-reviews/:reviewId`                  | doctor or nurse, SURGICAL_REVIEWS_VIEW           |
| POST   | `/admissions/:id/surgical-reviews/:reviewId/decision`         | doctor or nurse, SURGICAL_REVIEWS_DECIDE         |
| POST   | `/admissions/:id/surgical-reviews/:reviewId/coordination`     | doctor or nurse, SURGICAL_REVIEWS_COORDINATE     |
| POST   | `/admissions/:id/emergency-overrides`                         | doctor or nurse, OVERRIDES_EMERGENCY             |
| GET    | `/admissions/:id/emergency-overrides`                         | doctor or nurse, OVERRIDES_EMERGENCY             |
| POST   | `/admissions/:id/emergency-overrides/:overrideId/revoke`      | doctor or nurse, OVERRIDES_EMERGENCY             |

## Delivery, newborn and postpartum

All routes here: doctor or nurse only.

| Method | Path                                                       | Access                         |
| ------ | ---------------------------------------------------------- | ------------------------------ |
| POST   | `/admissions/:admissionId/delivery`                        | DELIVERY_CREATE                |
| GET    | `/admissions/:admissionId/delivery`                        | DELIVERY_VIEW                  |
| GET    | `/deliveries/:id`                                          | DELIVERY_VIEW                  |
| PATCH  | `/deliveries/:id`                                          | DELIVERY_UPDATE                |
| POST   | `/deliveries/:id/finalize`                                 | DELIVERY_FINALIZE              |
| POST   | `/deliveries/:deliveryId/newborns`                         | NEWBORN_REGISTER               |
| GET    | `/admissions/:admissionId/newborns`                        | NEWBORN_VIEW                   |
| GET    | `/newborns/:id`                                            | NEWBORN_VIEW                   |
| POST   | `/newborns/:newbornId/apgar`                               | APGAR_RECORD                   |
| GET    | `/newborns/:newbornId/apgar`                               | NEWBORN_VIEW                   |
| POST   | `/admissions/:admissionId/postpartum/maternal-assessments` | POSTPARTUM_ASSESS              |
| GET    | `/admissions/:admissionId/postpartum/maternal-assessments` | POSTPARTUM_VIEW                |
| POST   | `/newborns/:newbornId/postpartum/assessments`              | POSTPARTUM_ASSESS              |
| GET    | `/newborns/:newbornId/postpartum/assessments`              | POSTPARTUM_VIEW                |
| POST   | `/admissions/:admissionId/postpartum/discharge`            | POSTPARTUM_DISCHARGE_AUTHORIZE |
| POST   | `/newborns/:newbornId/postpartum/discharge`                | POSTPARTUM_DISCHARGE_AUTHORIZE |
| GET    | `/admissions/:admissionId/postpartum/discharges`           | POSTPARTUM_VIEW                |
