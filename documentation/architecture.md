# Architecture and developer guide

## Overview

LRMS is a web dashboard for ward PCs and an installable phone app (PWA) for doctors and nurses,
backed by one API and one PostgreSQL database.

```
Ward PC / phone browser (React PWA)
        │  HTTPS: REST /api/v1   and   WebSocket /socket.io
        ▼
API (Node.js, Express, Socket.IO)  ── outbox worker, alert resend/timeout worker, Web Push
        │  TypeORM
        ▼
PostgreSQL 16 (encrypted personal details, audit log, sequences, check constraints)
```

## Repository layout

| Folder                    | What is in it                                                                                                                                                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared`         | Enums, types, permissions (`ROLE_PERMISSIONS`), limits shared by API and web. Build it first.                                                                                                                                                                                                                              |
| `apps/api/src/modules/*`  | One folder per area: `admissions`, `beds`, `bed-allocations`, `wards`, `ward-staff`, `shifts`, `patient-assignments`, `patients`, `clinical-observations`, `clinical-care`, `postpartum-delivery`, `realtime`, `push`, `analytics`, `audit`, `users`. Each has routes, controller, service, schemas (zod) and DTO mapping. |
| `apps/api/src/common`     | Auth and CSRF middleware, encryption, password hashing, logging, errors, reference numbers                                                                                                                                                                                                                                 |
| `apps/api/src/database`   | 49 entities, 20 migrations, seeds                                                                                                                                                                                                                                                                                          |
| `apps/api/tests`          | `unit/` (services, mocked database) and `integration/` (real database)                                                                                                                                                                                                                                                     |
| `apps/web/src/features/*` | One folder per screen area; `components/layout` holds the top bar and navigation                                                                                                                                                                                                                                           |
| `apps/web/src/services`   | API client (`api.ts`), session handling, realtime socket                                                                                                                                                                                                                                                                   |

## Rules the code follows

1. Business rules live in services, never in controllers or React components.
2. Every route checks the role and permission; every patient route also checks that the user is on
   the patient's care team or has emergency access (`patient-authorization.service.ts`). Socket
   room joins use the same check.
3. Input is validated with zod on the server; the web forms validate too, but the server decides.
4. Times are stored in UTC and shown in Asia/Colombo, 24-hour.
5. Personal details (name, NIC, phone) are encrypted with AES-256-GCM, a new IV per value; NIC
   search uses an HMAC-SHA256 index. Reports and the ward board never show them.
6. Observations, alerts and audit entries are never edited. Corrections are new linked entries.
7. Changes that must happen together (admission and bed, escalation and alert) run in one database
   transaction with row locks.
8. Live updates go through Socket.IO rooms (`ward:<id>`, `admission:<id>`, one private room per
   user). Events: `alert:new`, `alert:state`, `alert:receipt`, `bed:updated`, `notification:*`.
9. Notifications are written to an outbox table in the same transaction and sent by a worker, so a
   crash cannot lose them.
10. Run **one API instance per database**. Socket.IO rooms live in that process's memory; a second
    instance on the same database can take an alert from the outbox and send it to its own
    (empty) sockets. Scaling out would need a Socket.IO adapter (for example Redis) first.

## Design decisions

1. **Monorepo with a shared package** so the API and web cannot disagree on enums and limits.
2. **Server-issued time only**: devices' clocks are never trusted for clinical times.
3. **Bed status (REQ-2.2)** is one column, `beds.status`, of the PostgreSQL enum
   `AVAILABLE | OCCUPIED | CLEANING | OUT_OF_SERVICE`. Whether cleaning has started comes from the
   open row in `bed_cleaning_records`; the state a bed was in before it went out of service comes
   from `bed_status_history`, so a bed that still needed cleaning returns to `CLEANING`.
4. **Coded values are enforced in the database.** The SRS values (care pathway, care plan state,
   admission status, bed status, escalation reason, delivery mode, amniotic
   fluid) are PostgreSQL enum types; other coded fields use check constraints.
5. **Reference numbers come from database sequences** so two people saving at the same moment
   never get the same number.
6. **React 18, Tailwind 3 and Express 4** are kept although the SRS names newer major versions;
   upgrading during the project would add risk without changing behaviour.

## Adding a feature

1. Add or change types and enums in `packages/shared`, then `pnpm --filter @lrms/shared build`.
2. If the database changes, add a migration in `apps/api/src/database/migrations` and register it in
   `apps/api/src/config/database.ts`.
3. Put the rule in the module's service; add the route with role and permission guards; validate the
   body with zod.
4. Add unit tests for the service; add an integration case if it changes access or a core flow.
5. Build the screen in `apps/web/src/features/<area>`, using the API client and the existing UI
   components. Check it at 390 px and 1366 px.
6. Run `pnpm run typecheck`, `pnpm run lint`, `pnpm run format:check`, the tests and the build.
7. Update `API_REFERENCE.md`, `traceability.md`, the user guide and, for anything that could affect
   a patient, `hazard-log.md`.

## Quality gates (CI)

GitHub Actions runs on every push: format check, lint, shared build, typecheck, all tests
(including the integration tests against a PostgreSQL service) and the build.
