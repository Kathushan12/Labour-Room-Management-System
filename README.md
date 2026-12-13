# Labour Room Management System (LRMS)

A web and mobile (PWA) system for the labour room of Ward 18, Department of Obstetrics and
Gynaecology, Colombo South Teaching Hospital (CSTH), Kalubowila, Sri Lanka. It covers a mother's
stay from admission and triage to delivery, discharge and bed turnover, and replaces untracked
phone calls to doctors with alerts that show when they were sent, received and acknowledged.

> **Status: in development.** LRMS is being built for Ward 18, but it has not yet been approved
> by the hospital for clinical use. It must not be used with real patient data until the hospital
> approves it. All data in this repository and in the demo database is made up. The system does not
> diagnose or make clinical decisions; doctors and nurses do.

## Contents

- [Why LRMS](#why-lrms)
- [Features](#features)
- [Who uses it](#who-uses-it)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Getting started (Windows)](#getting-started-windows)
- [Environment variables](#environment-variables)
- [Scripts](#scripts)
- [Testing and quality checks](#testing-and-quality-checks)
- [Security and privacy](#security-and-privacy)
- [Project status and known gaps](#project-status-and-known-gaps)
- [Team](#team)
- [Academic context](#academic-context)
- [References](#references)
- [Licence](#licence)

## Why LRMS

The Ward 18 labour room has 7 beds, of which 5 are currently working, and handles up to 190
admissions a month in busy months. Patient details are kept on paper Bed Head Tickets (BHTs) and
doctors are called by phone in emergencies. This leaves three problems:

1. There is no record of when an emergency call was made, whether it reached the doctor, or
   whether the doctor accepted it.
2. High-risk mothers cannot be picked out quickly across the ward, and long forms slow down urgent
   admissions.
3. When a normal delivery becomes an emergency cesarean section, the change is not recorded with a
   clear time and person.

In this version LRMS is used alongside the paper BHT, not instead of it.

## Features

Each feature maps to a user requirement (UR) in the Software Requirements Specification (SRS).

| SRS  | Feature                              | What it does                                                                                                                                                                                                                                                                                  |
| :--- | :----------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UR-1 | Accounts and access control          | Three roles (Administrator, Doctor, Nurse). No self-registration. Staff see only what their role and assigned patients allow. A doctor can open an unassigned patient in an emergency after giving a reason, and this is logged.                                                              |
| UR-2 | Bed management                       | The administrator sets the beds and marks them working or out of service. Beds are shown as Available, Occupied, Cleaning or Out of service on a live ward board.                                                                                                                             |
| UR-3 | Rapid admission and triage           | One short form: care pathway, gestation, risk flags, bed and attending doctor. Each admission gets a reference ID (`LR-YYMM-NNNN`). Name, NIC and phone are optional and stored encrypted. Two nurses cannot take the same bed.                                                               |
| UR-4 | Care team assignment                 | Each admission has an attending doctor and an assigned nurse. Doctors see a list of their patients. Shifts and handovers are recorded.                                                                                                                                                        |
| UR-5 | Maternal and fetal observations      | Blood pressure, pulse, blood glucose, fetal heart rate, amniotic fluid, contractions and labour progress, with a partograph view. Impossible values are rejected and values outside the SRS alert ranges are highlighted. Saved entries are never edited; a correction is a new linked entry. |
| UR-6 | Care-plan escalation                 | Escalate to emergency cesarean section with one action, one confirmation and a reason. Only a doctor can reverse it.                                                                                                                                                                          |
| UR-7 | Doctor alerts with proof of receipt  | The alert goes only to the attending doctor and moves through **Dispatched → Delivered → Acknowledged**, with each time recorded. Undelivered alerts are resent. If there is no acknowledgement in time, the ward sees "call doctor" with the doctor's phone number.                          |
| UR-8 | Delivery, discharge and bed turnover | Delivery mode and time, newborn record and APGAR score, postpartum checks, discharge or transfer with a destination. On discharge the bed moves to Cleaning, then back to Available.                                                                                                          |
| UR-9 | Reports and audit log                | Admissions, bed use, average length of stay, cleaning time and alert response times, without patient identities. Export as CSV or a printable page. Important actions are written to an audit log that cannot be edited.                                                                      |

The ward's alert timeout (default 180 seconds, adjustable by the administrator) and observation
intervals are still to be confirmed with Ward 18 staff (SRS Appendix C). Clinical thresholds used
for highlighting come from SRS REQ-5.4 and must be confirmed with ward staff before clinical use.

## Who uses it

| Role               | Device                         | Main tasks                                                                                                           |
| :----------------- | :----------------------------- | :------------------------------------------------------------------------------------------------------------------- |
| Nurse / Midwife    | Phone or tablet at the bedside | Admission, bed allocation, observations, escalation, discharge, bed cleaning                                         |
| Doctor             | Phone (often off-site) or PC   | Assigned patients, observations, escalation, acknowledging alerts                                                    |
| Ward administrator | Desktop                        | Beds, staff accounts, shifts, alert settings, reports, audit log. No access to patient personal or clinical details. |

Step-by-step instructions for each role are in the [user guide](USER_GUIDE.md).

## Architecture

LRMS uses a three-tier layered (MVC) architecture. Real-time alerts use the Observer
(publish-subscribe) pattern, and the care plan and alert life cycles use the State pattern.

```text
 Phone / tablet / PC (React PWA)
        │  REST /api/v1 (JSON)        Socket.IO (live alerts, bed board)
        ▼                              ▼
 apps/api  Express API ── auth, roles, patient checks ── services ── TypeORM
        │
        ▼
 PostgreSQL 16 (Docker in development)
```

```text
Labour-Room-Management-System/
├── apps/
│   ├── api/          # Express REST API, Socket.IO server, TypeORM entities and migrations, CLI tools
│   └── web/          # React + Vite web app and PWA (desktop dashboard and mobile layout)
├── packages/
│   └── shared/       # Shared enums, types, permissions and constants used by api and web
├── docker/           # PostgreSQL init script
├── .github/workflows # CI: format, lint, typecheck, tests, build
├── docker-compose.yml
└── .env.example
```

The web app calls the API at `/api/v1` on its own address. The web server on port 5173 (both
`pnpm run dev` and `vite preview`) forwards `/api` and `/socket.io` to the API on `PORT` (4000), so
a phone on the same Wi-Fi only needs the web address, and nothing in `.env` names an IP address.

## Tech stack

| Layer     | Technology                                                                                                                                 |
| :-------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend  | React 18, TypeScript, Vite 5, Tailwind CSS 3, shadcn/ui-style components, React Router 7, vite-plugin-pwa                                  |
| Backend   | Node.js, Express 4, TypeScript, Zod validation, Pino logging                                                                               |
| Real-time | Socket.IO 4                                                                                                                                |
| Database  | PostgreSQL 16, TypeORM 0.3 (changes only through migrations)                                                                               |
| Security  | Argon2id password hashing, JWT access tokens with rotating refresh cookie, CSRF protection, AES-256-GCM and HMAC-SHA256 (Node.js `crypto`) |
| Tooling   | pnpm workspaces, Docker Compose, ESLint, Prettier, Vitest, GitHub Actions                                                                  |

Exact versions are in each `package.json` and in `pnpm-lock.yaml`.

## Getting started (Windows)

Commands are for PowerShell. On macOS or Linux use `cp` instead of `Copy-Item`.

### Prerequisites

- [Node.js](https://nodejs.org/) 22.12 or later (CI uses Node.js 24)
- pnpm 12.18.0: `npm install -g pnpm@12.18.0`
- [Docker Desktop](https://www.docker.com/products/docker-desktop/) (for the development database)
- Git

### 1. Clone and configure

```powershell
git clone https://github.com/Kathushan12/Labour-Room-Management-System.git
cd Labour-Room-Management-System
Copy-Item .env.example .env
```

The values in `.env.example` are for local development only. Never use them anywhere else. If
you change `POSTGRES_PASSWORD` or `POSTGRES_PORT`, change them in `DATABASE_URL` too.

### 2. Start the database

```powershell
docker compose up -d
docker compose ps        # lrms-postgres-dev should show (healthy)
```

### 3. Install and build the shared package

```powershell
pnpm install
pnpm --filter @lrms/shared build
```

### 4. Create the database tables and first administrator

```powershell
pnpm --filter @lrms/api db:migrate              # create or update tables
pnpm --filter @lrms/api db:seed                 # roles, risk flags and the Ward 18 record
pnpm --filter @lrms/api auth:bootstrap-admin    # asks for the administrator's details and password
```

The administrator password must be at least 15 characters. The bootstrap tool only works while no
administrator exists, and it never accepts a password as a command-line argument (use the masked
prompt, `--password-stdin` or `--password-file`).

Optional, development only: load made-up beds, staff and admissions. It prints the demo logins and
resets their passwords on every run. It refuses to run in production.

```powershell
pnpm --filter @lrms/api db:seed:demo
```

### 5. Run

```powershell
pnpm run dev             # API and web together
```

| What      | Address                                   |
| :-------- | :---------------------------------------- |
| Web app   | http://localhost:5173                     |
| API       | http://localhost:4000/api/v1              |
| Liveness  | http://localhost:4000/api/v1/health/live  |
| Readiness | http://localhost:4000/api/v1/health/ready |

To open it on a phone, connect the phone to the same Wi-Fi (or hotspot) and go to one of the
`Network:` addresses Vite prints. The PC's address can change from network to network; outside
production the API accepts any localhost or private LAN address (10.x, 172.16–31.x, 192.168.x) on
the web port, so `.env` does not need editing. Installing it as an app on the phone needs HTTPS
(see below).

Run only one `pnpm run dev` at a time; the web port is fixed at 5173.

### HTTPS on the LAN (testing only)

1. Install [mkcert](https://github.com/FiloSottile/mkcert) (`winget install FiloSottile.mkcert`),
   then trust its local CA on the PC: `mkcert -install`.
2. From the repo root, create a certificate for this PC (`certs/` is git-ignored):

   ```powershell
   mkcert -cert-file certs/lrms-dev.pem -key-file certs/lrms-dev-key.pem localhost 127.0.0.1
   ```

3. In `.env` set:

   ```env
   WEB_HTTPS_CERT=certs/lrms-dev.pem
   WEB_HTTPS_KEY=certs/lrms-dev-key.pem
   WEB_ORIGIN=https://localhost:5173
   COOKIE_SECURE=true
   ```

4. Restart `pnpm run dev` and open `https://localhost:5173` or any `Network:` address Vite prints.
   On every start the web server checks that the certificate covers the PC's current addresses
   and, if mkcert is on `PATH`, remakes it for them; otherwise it prints the mkcert command to
   run. After joining another network, restart the web server.
5. On Android, copy `rootCA.pem` from the folder shown by `mkcert -CAROOT` to the phone, then
   **Settings → Security → Encryption & credentials → Install a certificate → CA certificate**.
   Open the address in Chrome and choose **Install app**.

The mkcert CA is for testing only. Never share `rootCA-key.pem`. When testing is finished,
remove the CA from the phone (**Trusted credentials → User**) and from the PC (`mkcert -uninstall`).
Leave `WEB_HTTPS_CERT` and `WEB_HTTPS_KEY` empty to go back to plain HTTP.

### Use on phones (Tailscale)

[Tailscale Serve](https://tailscale.com/kb/1312/serve) gives the PC one HTTPS address that never
changes, with a real certificate, so Chrome, Edge and Safari open and install the app without
installing a CA. Only devices signed in to the same tailnet can reach it; it is not on the public
internet.

1. Install Tailscale on the PC and on each phone ([tailscale.com/download](https://tailscale.com/download))
   and sign in to the same account (or invite the phones' users to the tailnet).
2. Once per tailnet, in the admin console under **DNS**, turn on **MagicDNS** and
   **HTTPS Certificates**.
3. Once per PC, from the repo root:

   ```powershell
   pnpm run tailscale:serve
   ```

   This runs `tailscale serve --bg` for the web server on port 5173 and prints the address,
   `https://<pc-name>.<tailnet>.ts.net`. Tailscale keeps serving it after restarts; stop it with
   `tailscale serve reset`.

4. Start LRMS as usual and open that address on the phone. `/api` and `/socket.io` go through the
   web server, so nothing else is exposed and `.env` needs no change.

### Troubleshooting

- **`client password must be a string`** when migrating: `DATABASE_URL` in `.env` has no
  password. Copy it again from `.env.example`.
- **Port 5433 already in use:** change `POSTGRES_PORT` and the port in `DATABASE_URL`, then
  `docker compose up -d` again.
- **Readiness returns 503:** the database is not reachable. Check `docker compose ps` and
  `docker compose logs postgres`.
- **Cannot find module `@lrms/shared`:** run `pnpm --filter @lrms/shared build`.

## Environment variables

All variables are listed with development values in [`.env.example`](.env.example). Copy it to
`.env`; `.env` is never committed.

| Group                | Variables                                                                                                                                                                                                                                                              |
| :------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Database (Docker)    | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_PORT`, `DATABASE_URL`                                                                                                                                                                                   |
| Server               | `NODE_ENV`, `PORT`, `WEB_ORIGIN`, `LOG_LEVEL`                                                                                                                                                                                                                          |
| Data encryption      | `LRMS_ENCRYPTION_KEY` (64 hex characters), `LRMS_HMAC_KEY` (at least 32 characters)                                                                                                                                                                                    |
| Sign-in and sessions | `JWT_ACCESS_EXPIRATION_SECONDS`, `SESSION_IDLE_TIMEOUT_MINUTES`, `SESSION_ABSOLUTE_TIMEOUT_HOURS`, `LOGIN_IP_MAX_FAILED_ATTEMPTS`, `TEMP_PASSWORD_EXPIRATION_HOURS`, `JWT_ISSUER`, `JWT_AUDIENCE`, `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`, `CSRF_SECRET`, `COOKIE_SECURE` |
| Web Push             | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (`mailto:` address). Generate with `pnpm --filter @lrms/api push:vapid`                                                                                                                                       |
| Web app              | `WEB_HTTPS_CERT`, `WEB_HTTPS_KEY` (optional local HTTPS); `VITE_API_BASE_URL` (optional, only to call an API on another host; set in the shell or `apps/web/.env`)                                                                                                     |
| Browser checks       | `E2E_ADMIN_USER`, `E2E_ADMIN_PASSWORD`, `E2E_NURSE_USER`, `E2E_NURSE_PASSWORD`, `E2E_DOCTOR_USER`, `E2E_DOCTOR_PASSWORD` (set in the shell)                                                                                                                            |

In production the API refuses to start with the development encryption, HMAC or CSRF secrets,
with `COOKIE_SECURE=false`, or without JWT or VAPID keys. In development and test, JWT keys are
created in `.keys/` if they are not set, and Web Push is turned off when the VAPID keys are empty.

## Scripts

Run from the repository root.

| Command                                        | What it does                                  |
| :--------------------------------------------- | :-------------------------------------------- |
| `pnpm run dev`                                 | Start API and web together                    |
| `pnpm run dev:api` / `pnpm run dev:web`        | Start one of them                             |
| `pnpm run build`                               | Build all packages                            |
| `pnpm run typecheck`                           | TypeScript check in all packages              |
| `pnpm run lint` / `pnpm run lint:fix`          | ESLint                                        |
| `pnpm run format` / `pnpm run format:check`    | Prettier                                      |
| `pnpm run test`                                | Run tests in all packages                     |
| `pnpm --filter @lrms/api test:coverage`        | API tests with a coverage report              |
| `pnpm run clean`                               | Remove `node_modules` and build output        |
| `pnpm run tailscale:serve`                     | Serve the web app at the PC's ts.net address  |
| `pnpm --filter @lrms/api db:migrate`           | Apply database migrations                     |
| `pnpm --filter @lrms/api db:seed`              | Load reference data (roles, risk flags, ward) |
| `pnpm --filter @lrms/api db:seed:demo`         | Load made-up demo data (development only)     |
| `pnpm --filter @lrms/api auth:bootstrap-admin` | Create the first administrator                |
| `pnpm --filter @lrms/api push:vapid`           | Print a new VAPID key pair for `.env` (dev)   |

## Testing and quality checks

GitHub Actions runs these on every push and pull request to `main`, against a PostgreSQL 16
service:

```powershell
pnpm run format:check
pnpm run lint
pnpm --filter @lrms/shared build
pnpm run typecheck
pnpm run test
pnpm run build
```

API unit tests use Vitest and live in `apps/api/tests/unit/` (529 tests in 44 files). They cover the
services for admission and triage, risk flags, beds and bed allocation, observations and the
partograph, escalation and doctor alerts, emergency access and emergency response, care plans,
surgical review, delivery, newborns and discharge, care teams, ward rosters, shifts and handover,
staff accounts, patient identity, notifications, reports and the audit log, plus patient access
rules, role permissions, account lockout, request validation and web push. For a
coverage report of the service layer (text summary, plus HTML and lcov in `apps/api/coverage/`):

```powershell
pnpm --filter @lrms/api test:coverage
```

API integration tests (`apps/api/tests/integration/`, 16 tests) run the real API against an empty
PostgreSQL database that they rebuild from the migrations on every run. They are skipped unless
`INTEGRATION_DATABASE_URL` names a database ending in `_it` or `_test`; CI sets it.

```powershell
$env:INTEGRATION_DATABASE_URL = "postgresql://<user>:<password>@127.0.0.1:5433/lrms_it"
pnpm --filter @lrms/api test:integration
```

The browser checks in `apps/web/e2e/` (phone layout and usability) need Playwright installed
separately; see the comment at the top of each script.

Service-layer line coverage is 91% (13 December 2026: 640 unit and 16 integration tests), above
the SRS target of 70%.

## Security and privacy

LRMS handles health data, which is a special category of personal data under Sri Lanka's
[Personal Data Protection Act, No. 9 of 2022](https://dpa.gov.lk/acts/Data%20Protection%20Act%20SL%20-%20English%20%282%29.pdf)
and its [Amendment Act, No. 22 of 2025](https://dpa.gov.lk/acts/22-2025_E_251104_201549%20%281%29.pdf).

- **No real patient data** in this repository, in issues, in screenshots or in test databases.
  Real data may be used only after the hospital approves the system and where it is hosted.
- Only the data needed is collected. Name, NIC and phone number are optional, encrypted with
  AES-256-GCM, and never shown on the ward board or in reports. NIC search uses an HMAC-SHA256
  index.
- Passwords are hashed with Argon2id and must be at least 15 characters. Accounts lock for 15
  minutes after 5 failed sign-ins. Sessions end after 12 hours, or after 60 minutes without
  activity.
- Short-lived access tokens, a rotating HTTP-only refresh cookie, CSRF and origin checks.
- Role and patient-assignment checks on the server for every request and real-time event. The
  administrator cannot see patient details.
- Audit log of sign-ins, account changes, emergency access, care-plan changes, alert updates and
  discharges. Audit and alert records cannot be edited.
- A privacy notice is available from the sign-in screen.

Report a security problem directly to a team member, not in a public issue.

## Project status and known gaps

All nine SRS feature groups are implemented and tested; see the
[test report](https://github.com/Kathushan12/Labour-Room-Management-System/wiki/Test-Report) and [traceability matrix](https://github.com/Kathushan12/Labour-Room-Management-System/wiki/Traceability-Matrix).
Delivery documents (installation, runbook, downtime procedure, hazard log, handover and more) are on the
[project wiki](https://github.com/Kathushan12/Labour-Room-Management-System/wiki); the REST API is listed in [API_REFERENCE.md](API_REFERENCE.md).

Status of the remaining items: [open items](https://github.com/Kathushan12/Labour-Room-Management-System/wiki/Open-Items). Before any pilot:

- Hosting with HTTPS (also needed for alerts on locked phones), with the daily backup scheduled and
  copied off site. Backup and restore scripts exist and a restore was tested.
- Ward confirmation of the provisional settings, hazard ratings and change requests
  ([sign-off sheet](https://github.com/Kathushan12/Labour-Room-Management-System/wiki/Ward-Sign-off-Sheet)).
- Hospital approval, clinical safety review and user acceptance testing with Ward 18 staff
  ([UAT plan](https://github.com/Kathushan12/Labour-Room-Management-System/wiki/UAT-Plan)); checks on the ward's own PCs and doctors' phones.

## Team

CO2307 Software Engineering, Group 07.

| Member                                                   | Responsibilities                                                            |
| :------------------------------------------------------- | :-------------------------------------------------------------------------- |
| [Thilan Pramuditha](https://github.com/ThilanPramuditha) | Frontend and mobile layout, testing and fixes, GitHub, project management   |
| [Kathushan T.](https://github.com/Kathushan12)           | Initial setup (Docker, PostgreSQL, monorepo), backend API, real-time alerts |
| Aeroshika T.                                             | Requirements (SRS), presentations, database design                          |
| Manivannan I. (Inthusha)                                 | Requirements (SRS), presentations, database design                          |

We thank the doctors, midwives and nursing staff of Ward 18, Colombo South Teaching Hospital, for
explaining their daily labour room work.

## Academic context

LRMS is also the group project for CO2307 Software Engineering, Department of Computer
Engineering, Faculty of Engineering, University of Sri Jayewardenepura (2026). The requirements are
set out in the group's SRS (submitted 12 November 2026), which follows the IEEE SRS template.

## References

- Personal Data Protection Act, No. 9 of 2022, Sri Lanka.
  [PDF](https://dpa.gov.lk/acts/Data%20Protection%20Act%20SL%20-%20English%20%282%29.pdf)
- Personal Data Protection (Amendment) Act, No. 22 of 2025, Sri Lanka.
  [PDF](https://dpa.gov.lk/acts/22-2025_E_251104_201549%20%281%29.pdf)
- Gazette Extraordinary No. 2498/16 (22 July 2026): key parts of the Act take effect on
  1 January 2027. Published on [documents.gov.lk](https://documents.gov.lk/).
- World Health Organization (2021). _WHO labour care guide: user's manual._
  [Link](https://www.who.int/publications/i/item/9789240017566)
- World Health Organization (2016). _Standards for improving quality of maternal and newborn care
  in health facilities._ [Link](https://www.who.int/publications/i/item/9789241511216)

## Licence

No open-source licence has been granted. All rights are reserved by the project team until terms
are agreed with the hospital and the course supervisor. Please ask before reusing this code.
