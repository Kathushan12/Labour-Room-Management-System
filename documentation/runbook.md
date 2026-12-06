# Operations runbook

For the person who keeps LRMS running. Commands assume the repository folder on the server and
PowerShell; on Linux use the same commands in a shell.

## Start and stop

| Task                       | How                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------ |
| Start database (Docker)    | `docker compose up -d` (container `lrms-postgres-dev`, port 5433 on this PC only)    |
| Check database             | `docker compose ps` shows `healthy`                                                  |
| Start API (server)         | `pnpm --filter @lrms/api start` (or the service manager: `systemctl start lrms-api`) |
| Start API and web (laptop) | `pnpm run dev` (web on 5173, API on 4000)                                            |
| Stop API                   | stop the service (`systemctl stop lrms-api`), or Ctrl+C in its window                |
| Stop database              | `docker compose stop` (data is kept in the `lrms_postgres_dev_data` volume)          |
| Web app                    | static files (`apps/web/dist`); served by the reverse proxy, nothing to start        |

Order: database first, then API, then web. Stop in the reverse order. Never run
`docker compose down -v`: `-v` deletes the database volume.

Stopping the API stops alerts. Tell the ward first and switch to the paper procedure
(`downtime-procedure.md`).

## Health checks

| Address                | Meaning                                             |
| ---------------------- | --------------------------------------------------- |
| `/api/v1/health/live`  | 200: the API process is running                     |
| `/api/v1/health/ready` | 200: the API can reach the database; 503: it cannot |

Point an uptime monitor at `/health/ready` every minute and alert the maintainer on two failures.
The top bar of every screen shows **Live**, **Reconnecting** or **Offline** for each user.

## Logs

The API writes JSON lines to standard output (pino). Passwords, tokens, cookies and personal
details are redacted. Keep logs for 30 days (confirm with the hospital). Useful fields: `level`,
`msg`, `req.id` (also in the `X-Request-ID` reply header, quote it when reporting a fault).

## Backups and restore

Scripts (PowerShell, repository root): `scripts/db-backup.ps1` and `scripts/db-restore.ps1`. They
run `pg_dump`/`pg_restore` inside the database container, so nothing else needs installing.
Backups are written to `backups/` (git-ignored: they contain patient data).

**Daily backup** (schedule it with Task Scheduler; keep 30 days; copy each file off the server
and encrypt the copy):

```powershell
powershell -NoProfile -File scripts/db-backup.ps1 -Database lrms_dev -KeepDays 30
```

The script dumps in custom format (`-Fc`), checks that `pg_restore` can read the file, and deletes
backups of that database older than `-KeepDays`.

**Monthly restore drill** (never into the live database). Restores into a new empty database,
compares the row count of every table with the source, then drops the copy:

```powershell
powershell -NoProfile -File scripts/db-restore.ps1 -File backups\lrms_dev-20261206-182304.dump `
  -Database lrms_restore_check -CompareWith lrms_dev -DropAfter
```

It exits with code 1 if any count differs. Run it straight after the backup: the live database
keeps changing (sign-ins, audit entries), so later counts drift. Drill on 6 December 2026: 49
tables and 13,292 rows restored, all counts matched.

**Recovering after data loss:** stop the API, restore the latest good backup into an empty
database (for example `lrms_recovered`, without `-CompareWith`), point `DATABASE_URL` at it, run
the migrations (below), start the API and check `/health/ready`. The restore script refuses a
database that already has tables, so it cannot overwrite data.

A backup is useless without `LRMS_ENCRYPTION_KEY` and `LRMS_HMAC_KEY`; keep those separately.
Target (to agree with the hospital): lose at most 24 hours of data, restore within 4 hours.

## Migrations

Schema changes ship as TypeORM migrations in `apps/api/src/database/migrations`.

1. Back up the database (above).
2. `pnpm --filter @lrms/shared build`
3. `pnpm --filter @lrms/api db:migrate` (uses `DATABASE_URL`; prints each migration applied, or
   "No pending migrations").
4. Start the API and check `/api/v1/health/ready`.

Migrations run in one transaction, so a failed migration leaves the schema unchanged. Never run
`db:seed:demo` or `db:seed:demo-admissions` on a hospital database: they reset demo passwords and
add made-up patients.

## Accounts

- New staff: administrator → **Staff Accounts** → add; give the temporary password in person; it
  must be changed at first sign-in and expires after 24 hours.
- Forgotten password: administrator → **Reissue credential**.
- Leaver: deactivate the same day; all their open sessions end within seconds.
- Locked out: the account unlocks after 15 minutes, or the administrator reissues the credential.
- Review the account list monthly with the sister in charge.

## Rotating secrets

Secrets live only in the server's environment (`.env` or the service manager), never in the
repository. After any change, restart the API and run the health checks.

| Secret                                 | How                                                                                                          | Effect                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Database password                      | change in PostgreSQL and in `DATABASE_URL`, restart API                                                      | none for users                         |
| `CSRF_SECRET`, JWT keys                | change in the environment, restart API                                                                       | everyone signs in again                |
| VAPID keys                             | new pair, restart API                                                                                        | doctors must allow notifications again |
| `LRMS_ENCRYPTION_KEY`, `LRMS_HMAC_KEY` | do not change on a live system without a re-encryption plan; stored personal details would become unreadable | —                                      |

## Access from phones (Tailscale)

Phones reach the laptop or server through Tailscale Serve, which gives one fixed HTTPS address
with a real certificate, visible only to devices signed in to the same tailnet.

| Task                 | How                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------ |
| First set-up         | Tailscale on the PC and each phone, same tailnet; MagicDNS and HTTPS Certificates on |
| Serve the web app    | `pnpm run tailscale:serve` (prints `https://<pc>.<tailnet>.ts.net`)                  |
| Check                | `tailscale serve status`                                                             |
| Stop serving         | `tailscale serve reset`                                                              |
| Remove a lost phone  | Tailscale admin console → Machines → remove the device; deactivate the user in LRMS  |
| Add a doctor's phone | invite the user to the tailnet; they sign in to Tailscale, then open the address     |

Only port 5173 (the web server) is served; `/api` and `/socket.io` go through it, so the API and
database are never exposed. Locked-phone alerts need this HTTPS address (or another trusted HTTPS
host).

## Common faults

| Symptom                                              | Likely cause                                    | Fix                                        |
| ---------------------------------------------------- | ----------------------------------------------- | ------------------------------------------ |
| Everyone sees **Offline**                            | API or proxy down                               | check `/health/live`, restart API          |
| **Reconnecting** that never clears                   | WebSocket blocked by the proxy                  | check the `/socket.io/` upgrade settings   |
| Readiness 503                                        | database down or password changed               | `docker compose ps`, check `DATABASE_URL`  |
| Doctor's phone gets alerts only when the app is open | notifications not allowed, or not HTTPS         | allow notifications; check the certificate |
| Sign-in fails for everyone after a move              | wrong `WEB_ORIGIN` or `COOKIE_SECURE` over HTTP | fix the environment, restart               |
| All users locked out together                        | API behind a proxy without `TRUST_PROXY`        | set `TRUST_PROXY=1`, restart               |

## Releases and rollback

1. Back up the database.
2. Deploy as in `installation.md` section 6.
3. If the new version fails: stop the API, check out the previous release tag, build, restore the
   backup taken in step 1 if a migration changed data, start the API, run the health checks.
4. Record what happened in the release notes.
