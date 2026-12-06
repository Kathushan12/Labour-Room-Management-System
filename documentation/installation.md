# Installation and deployment guide

For the IT person or maintainer who installs LRMS. A developer laptop setup is in the main
`README.md` ("Getting started"). This guide covers a server for a pilot or for production.
Hosting (hospital server or cloud) is a decision for the hospital; the steps below work on either.

## 1. What you need

| Item          | Version or size                                                              |
| ------------- | ---------------------------------------------------------------------------- |
| Server        | Linux or Windows, 2 CPU cores, 4 GB RAM, 20 GB disk is enough for one ward   |
| Node.js       | 20 or later (tested with 24)                                                 |
| pnpm          | 12.18.0 (`npm install -g pnpm@12.18.0`)                                      |
| PostgreSQL    | 16 (Docker image `postgres:16` or a managed service)                         |
| Reverse proxy | nginx, Caddy or IIS, with an HTTPS certificate the ward PCs and phones trust |
| Network       | Ward PCs and doctors' phones must reach the server over HTTPS                |

HTTPS is required in production: cookies are marked Secure, the app installs on phones only over
HTTPS, and doctors' phones receive alerts while locked only over HTTPS (Web Push).

## 2. Secrets and environment

Create the environment file on the server (never commit it). Start from `.env.example` and set:

| Variable                                                 | Production value                                                                                          |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                               | `production`                                                                                              |
| `PORT`                                                   | API port behind the proxy, for example `4000`                                                             |
| `DATABASE_URL`                                           | `postgresql://<app user>:<password>@<host>:5432/<database>`                                               |
| `WEB_ORIGIN`                                             | the public address, for example `https://lrms.example.lk`                                                 |
| `LRMS_ENCRYPTION_KEY`                                    | new random 64 hex characters (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `LRMS_HMAC_KEY`                                          | new random value, at least 32 characters, different from every other secret                               |
| `CSRF_SECRET`                                            | new random value, at least 32 characters                                                                  |
| `JWT_PRIVATE_KEY`, `JWT_PUBLIC_KEY`                      | an RSA key pair (PEM)                                                                                     |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | from `pnpm --filter @lrms/api push:vapid`; subject is a `mailto:` address of the maintainer               |
| `COOKIE_SECURE`                                          | `true`                                                                                                    |
| `TRUST_PROXY`                                            | `1` when one reverse proxy sits in front of the API                                                       |
| `LOG_LEVEL`                                              | `info`                                                                                                    |

The API refuses to start in production with the development secrets, with `COOKIE_SECURE=false`
or without JWT or VAPID keys.

**Back up `LRMS_ENCRYPTION_KEY` and `LRMS_HMAC_KEY` separately from the database** (for example in
a sealed envelope with the hospital IT lead). Without them, patient names, NIC and phone numbers in
the database cannot be read.

## 3. Database

1. Create a database and an application user that owns it.
2. Make sure daily backups are set up before the first real admission (see `runbook.md`).

## 4. Build and first start

```powershell
git clone <repository address>
cd Labour-Room-Management-System
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter @lrms/api db:migrate
pnpm --filter @lrms/api db:seed
pnpm --filter @lrms/api auth:bootstrap-admin
```

`db:seed` loads roles, risk flags and the Ward 18 record. Never run `db:seed:demo` on a real
system (it refuses in production). `auth:bootstrap-admin` asks for the first administrator's
details; the password must be at least 15 characters.

Start the API (keep it running with a service manager such as systemd, PM2 or NSSM on Windows):

```powershell
pnpm --filter @lrms/api start
```

The web app is static files in `apps/web/dist/`. Serve them from the reverse proxy, and forward
`/api/` and `/socket.io/` (with WebSocket upgrade) to the API port.

Example nginx site (adjust names and paths):

```nginx
server {
  listen 443 ssl;
  server_name lrms.example.lk;
  ssl_certificate     /etc/ssl/lrms.pem;
  ssl_certificate_key /etc/ssl/lrms-key.pem;

  root /srv/lrms/apps/web/dist;
  location / { try_files $uri /index.html; }

  location /api/ {
    proxy_pass http://127.0.0.1:4000;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto https;
  }
  location /socket.io/ {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  }
}
```

## 5. Check it works

1. `https://<address>/api/v1/health/live` returns 200.
2. `https://<address>/api/v1/health/ready` returns 200 (503 means the database is not reachable).
3. Sign in as the administrator, create the ward's beds and staff accounts (Staff Accounts page),
   set the alert timeout, and give each staff member their temporary password in person.
4. On a doctor's phone, open the address, choose **Install app**, sign in and allow notifications.
   Send a test escalation from a nurse account on a test admission, then discharge it.

## 6. Upgrades

1. Read the release notes.
2. Take a database backup.
3. `git pull`, `pnpm install --frozen-lockfile`, `pnpm run build`,
   `pnpm --filter @lrms/api db:migrate`, then restart the API.
4. Repeat the checks in section 5. To roll back, see `runbook.md`.
