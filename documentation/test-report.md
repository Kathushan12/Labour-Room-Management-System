# Test report

System: LRMS, Ward 18 labour room, Colombo South Teaching Hospital
Version: 0.1.0, branch `thilan/final-audit`, 6 December 2026
Data: made-up patients and staff only. No real patient data was used.

## 1. Summary

| Check                                   | Result                                                                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| API unit tests                          | 529 passed, 0 failed (44 files)                                                                                                        |
| API integration tests (real PostgreSQL) | 16 passed, 0 failed                                                                                                                    |
| Web unit and component tests            | 55 passed, 0 failed (12 files)                                                                                                         |
| Service code coverage (lines)           | 82.9 % (SRS DEP-4 target: 70 %)                                                                                                        |
| TypeScript typecheck                    | passes (shared, api, web)                                                                                                              |
| ESLint                                  | 0 errors, 0 warnings                                                                                                                   |
| Prettier format check                   | passes                                                                                                                                 |
| Production build                        | passes (api and web, PWA service worker built)                                                                                         |
| Manual browser checks                   | every screen opened for each role on desktop (1366 px) and phone (390 px) widths; every form saved once on a test copy of the database |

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

## 4. Defects found and fixed during testing (November–December 2026)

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

## 5. Known limits and open items

1. **Phone alerts while the screen is locked** need the system to be served over HTTPS from a host
   the phones trust. On the laptop demo, alerts arrive while the app is open.
2. **Load and soak testing** (20 users, 50 alerts, 12 hours) is not done yet; alert timing was
   checked by hand on one laptop and one phone.
3. **PDF export** uses the browser's print to PDF from the print view.
4. **Usability testing with ward staff, device matrix on the ward's own PCs and phones, OWASP ZAP
   scan and backup-restore drill** are planned for the pilot phase (see `handover.md`).
5. Changed in code and waiting for ward approval (see `change-requests.md`): the bed board shows
   the current care plan; the alert timeout and the report target are both 180 s; clinical
   decisions start blank.
6. Minor, recorded for later: ending a ward-staff assignment does not end that person's patient
   assignments; cancelling an emergency response sends no live update; the newborn reference uses a
   random suffix rather than a sequence.
