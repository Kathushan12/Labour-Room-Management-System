# Test report

System: LRMS, Ward 18 labour room, Colombo South Teaching Hospital
Version: 0.1.0, branch `thilan/final-gaps`, 6 December 2026
Data: made-up patients and staff only. No real patient data was used.

## 1. Summary

| Check                                   | Result                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API unit tests                          | 544 passed, 0 failed (45 files)                                                                                                                                                                                                                                                                                                                                                                                              |
| API integration tests (real PostgreSQL) | 16 passed, 0 failed                                                                                                                                                                                                                                                                                                                                                                                                          |
| Web unit and component tests            | 58 passed, 0 failed (12 files)                                                                                                                                                                                                                                                                                                                                                                                               |
| Service code coverage (lines)           | 84.8 % (statements 84.2 %; SRS DEP-4 target: 70 %)                                                                                                                                                                                                                                                                                                                                                                           |
| TypeScript typecheck                    | passes (shared, api, web)                                                                                                                                                                                                                                                                                                                                                                                                    |
| ESLint                                  | 0 errors, 0 warnings                                                                                                                                                                                                                                                                                                                                                                                                         |
| Prettier format check                   | passes                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Dependency audit (`pnpm audit`)         | no known vulnerabilities (zod 4, vite 8)                                                                                                                                                                                                                                                                                                                                                                                     |
| Production build                        | passes (api and web, PWA service worker built)                                                                                                                                                                                                                                                                                                                                                                               |
| Manual browser checks                   | every screen opened for each role on desktop (1366 px) and phone (390 px) widths; every form saved once on a test copy of the database. 6 December 2026: responsive audit (`apps/web/e2e/mobile-audit.mjs`) as nurse and doctor at 390 and 1366 px, 298 checks, 0 failures after fixing two phone overflows; provisional ward settings checked on screen as nurse and doctor (due reminders, glucose marker, settings label) |

Each requirement and the test that covers it is listed in `traceability.md`.

## 2. How the system was tested

1. **API unit tests** (`apps/api/tests/unit`, Vitest). Each service is tested with an in-memory
   stand-in for the database, so business rules are checked quickly and without real data: access
   rules, closed-admission locks, escalation and alert states, reference numbers, report export,
   audit wording, handover rules, password and lockout rules, encryption of personal details.
2. **API integration tests** (`apps/api/tests/integration`). The real API runs against a throwaway
   PostgreSQL database that is rebuilt from the migrations on every run (the test refuses any
   database whose name does not end in `_it` or `_test`). It signs in as each role and checks:
   health checks, wrong-password handling, missing token, CSRF on cookie refresh, nurse access to her
   patient, admin blocked from clinical records, nurse blocked from report export, the full
   escalation (nurse escalates, second escalation refused, nurse cannot acknowledge, doctor
   acknowledges, receipt shows ACKNOWLEDGED) and the audit entry without clinical notes.
   These run in CI on every push.
3. **Web tests** (`apps/web/test`, Vitest with Testing Library): Colombo time display, labels,
   alert feed rules, the API client (tokens, CSRF, refresh on 401, offline refusal of changes, error
   status), the route guard (signed out, password change, role, permission), the connection status
   badge, the escalation dialog (confirmation names Ref ID and bed, reason "Other" needs text,
   already escalated) and the postpartum check form (all vitals sent, blanks left out, errors shown).
4. **Manual end-to-end checks** in a real browser against a separate test database
   (`lrms_test`, API on port 4100, web on port 5174), at phone and desktop widths, for nurse,
   doctor and administrator: sign in, bed board, admission, observations, escalation and
   acknowledgement, care plans, surgical review, emergency response, delivery, newborn, Apgar,
   postpartum checks, discharge, bed cleaning, shifts and handover, staff accounts, reports and
   audit log. Two-browser checks were used for live updates and parallel saves.

## 3. How to run the tests

```powershell
pnpm --filter @lrms/shared build
pnpm run typecheck
pnpm run lint
pnpm run format:check
pnpm --filter @lrms/api test
pnpm --filter @lrms/api test:coverage
pnpm --filter @lrms/web test
```

Integration tests need an empty database whose name ends in `_it` (it is wiped on every run):

```powershell
$env:INTEGRATION_DATABASE_URL = "postgresql://<user>:<password>@127.0.0.1:5433/lrms_it"
pnpm --filter @lrms/api test:integration
```

## 4. Load test (PER-1, PER-2, PER-3, REQ-2.7, REQ-7.9)

`apps/api/tests/load/load-test.mjs` (autocannon and Socket.IO clients). Run it against the test
database only; it signs in many times, saves observations, escalates and reverses one admission
and cycles cleaning on one free bed:

```powershell
$env:LOAD_API = "http://localhost:4100/api/v1"   # API on lrms_test
$env:LOAD_NURSE_USER = "nurse.fernando"; $env:LOAD_NURSE_PASSWORD = "<demo password>"
$env:LOAD_DOCTOR_USER = "dr.perera";     $env:LOAD_DOCTOR_PASSWORD = "<demo password>"
pnpm --filter @lrms/api test:load
```

What it does, with 30 connections (PER-2: "30 users online"):

1. **Sign in:** `POST /auth/login` for 15 s.
2. **Bed board:** `GET /wards/{id}/bed-board` for 15 s.
3. **Observation save:** 300 maternal observations (`POST /admissions/{id}/observations/maternal`).
4. **Alert delivery:** 20 escalations while the bed board is under the same 30-connection load.
   A doctor client confirms receipt as the app does; the time is measured from sending the
   escalation to the ward board (nurse socket in the ward room) receiving `alert:state`
   DELIVERED; then from the doctor's Acknowledge to the board receiving ACKNOWLEDGED. Each
   escalation is reversed by the doctor before the next one.
5. **Bed change:** 20 cleaning start and finish cycles on one free bed, timed until the ward board
   receives `bed:updated`.

p95 is calculated from every response time. Result on 6 December 2026: the API in development
mode (`tsx`, not the compiled build) on the same laptop as PostgreSQL, the web server and a second
API, database `lrms_test`. Two runs, same settings:

| Scenario                                    | SRS target (p95)       | Run 1 p95 | Run 2 p95 | Errors | Result                 |
| ------------------------------------------- | ---------------------- | --------- | --------- | ------ | ---------------------- |
| Sign in                                     | ≤ 1 s (PER-2)          | 1,058 ms  | 620 ms    | 0      | Borderline (see below) |
| Bed board                                   | ≤ 1 s (PER-2)          | 595 ms    | 604 ms    | 0      | Pass                   |
| Observation save                            | ≤ 1 s (PER-2)          | 400 ms    | 477 ms    | 0      | Pass                   |
| Escalation reaches the doctor (`alert:new`) | ≤ 2 s (PER-1)          | 781 ms    | 751 ms    | 0      | Pass                   |
| Alert Delivered shown on the ward board     | ≤ 2 s (PER-1, 7.9)     | 872 ms    | 832 ms    | 0      | Pass                   |
| Acknowledged shown on the ward board        | ≤ 2 s (REQ-7.9)        | 290 ms    | 317 ms    | 0      | Pass                   |
| Bed change shown on the ward board          | ≤ 2 s (REQ-2.7, PER-3) | 198 ms    | 243 ms    | 0      | Pass                   |

Requests per run: about 450–760 sign-ins, 780–900 bed board reads, 300 observation saves,
20 alerts, 40 bed changes; no errors in either run.

**Sign-in:** 30 people signing in at the same instant is far above real use (a shift change is a
handful of sign-ins a minute). Passwords are hashed with Argon2id, which is deliberately slow to
resist guessing, so sign-in is the slowest request. Run 1 was 58 ms over the target. Production
hardware and the compiled build will be faster. Re-run on the hospital server before the pilot.

An earlier attempt with two API instances on the same database lost alerts to the other instance,
which had no doctor connected. LRMS supports one API instance per database; see `architecture.md`
before scaling out.

## 5. PDF export (REQ-9.5)

PDF is produced by the browser's print from the report's print view (no PDF library). All 13
report types were printed to PDF with headless Microsoft Edge on 6 December 2026:

- Page size A4 portrait (`@page { size: A4 }`; before this change it printed on US Letter).
- The widest report (clinical alert response, 9 columns, 100 alerts, 6 pages) fits the page width:
  every alert row and every column, including the last two, is in the PDF text; the table header
  repeats on each page and rows are not split across pages.
- To save: open the report, choose **Print**, select **Save as PDF**, paper A4, margins Default,
  and leave **Headers and footers** off.

## 6. Defects found and fixed during testing (November–December 2026)

| Area                         | Defect                                                                                                  | Fix                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Care plans, surgical reviews | Could be changed after the mother was discharged                                                        | Refused on closed admissions; only closing an open plan is allowed |
| Audit log                    | Administrator could read clinical notes in audit details                                                | Clinical note fields hidden from the audit view                    |
| Shift handover               | Handover to yourself, or to a non-clinical user, was accepted; admin could acknowledge for someone else | Refused; only the named incoming staff member can acknowledge      |
| Reference numbers            | Care plan, emergency, surgical review and delivery numbers could collide when two people saved at once  | Numbers now come from database sequences                           |
| Report export                | HTML print view did not escape text; commas split CSV cells; times shown in UTC                         | Escaped, quoted, shown in Colombo time                             |
| Analytics                    | Custom date range ended one day early and started at UTC midnight                                       | Whole Colombo days, end day included                               |
| Notifications                | Unread count counted read notifications                                                                 | Fixed (`IsNull` filter)                                            |
| Postpartum check             | Respiratory rate and fundal height were sent but had no input                                           | Inputs added                                                       |
| Web client                   | Every failed call reported HTTP 400, so "access denied" was never shown                                 | Real HTTP status kept                                              |
| Sign-in                      | Unknown username answered slightly differently from a wrong password                                    | Same message and same work for both                                |
| Patient screen               | After discharge the observation tab still offered new entries and escalation (the server refused them)  | Buttons hidden on closed admissions; doctors keep "Amend"          |
| Navigation                   | Administrator's dashboard linked to observation pages they are not allowed to open                      | Menu items follow the page's permission                            |
| Bed reports                  | Current-month occupancy divided by the whole month; daily trend shifted a day and ran into the future   | Divided by time passed; Colombo days up to today                   |
| Partograph                   | Reference-line switch smaller than 44 px on phones                                                      | Full-size touch target                                             |

## 7. Known limits and open items

1. **Phone alerts while the screen is locked** need the system to be served over HTTPS from a host
   the phones trust. On the laptop demo, alerts arrive while the app is open.
2. **Load test** done on one laptop (section 4). A 12-hour soak test and a re-run on the hospital
   server are still to do.
3. **PDF export** uses the browser's print to PDF from the print view (section 5).
4. **Usability testing with ward staff, device matrix on the ward's own PCs and phones and an
   OWASP ZAP scan** are planned for the pilot phase (see `handover.md`). The backup-restore drill
   was done on 6 December 2026 (`runbook.md`).
5. Proposed and waiting for ward approval (see `change-requests.md`): the bed board shows the
   current care plan; the alert timeout and the report target are both 180 s; clinical decisions
   start blank; the provisional glucose range and observation intervals (NICE NG235, NG229, NG3).
6. Minor, recorded for later: ending a ward-staff assignment does not end that person's patient
   assignments; cancelling an emergency response sends no live update; the newborn reference uses a
   random suffix rather than a sequence.
