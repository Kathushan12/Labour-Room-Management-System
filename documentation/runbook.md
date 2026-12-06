# Operations runbook

For the person who keeps LRMS running. Commands assume the repository folder on the server and
PowerShell; on Linux use the same commands in a shell.

## Start and stop

| Task                    | How                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------ |
| Start database (Docker) | `docker compose up -d`                                                               |
| Start API               | `pnpm --filter @lrms/api start` (or the service manager: `systemctl start lrms-api`) |
| Stop API                | stop the service, or Ctrl+C in its window                                            |
| Web app                 | static files; served by the reverse proxy, nothing to start                          |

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

Daily backup (keep 30 days; copy off the server; encrypt the copy):

```powershell
docker exec lrms-postgres-dev pg_dump -U postgres -Fc lrms > lrms-$(Get-Date -Format yyyyMMdd).dump
```

Restore into an empty database (test this every month on a spare database, never on the live one
unless recovering):

```powershell
docker exec -i lrms-postgres-dev pg_restore -U postgres -d lrms_restore --no-owner < lrms-20261206.dump
```

A backup is useless without `LRMS_ENCRYPTION_KEY` and `LRMS_HMAC_KEY`; keep those separately.
Target (to agree with the hospital): lose at most 24 hours of data, restore within 4 hours.

## Accounts

- New staff: administrator → **Staff Accounts** → add; give the temporary password in person; it
  must be changed at first sign-in and expires after 24 hours.
- Forgotten password: administrator → **Reissue credential**.
- Leaver: deactivate the same day; all their open sessions end within seconds.
- Locked out: the account unlocks after 15 minutes, or the administrator reissues the credential.
- Review the account list monthly with the sister in charge.

## Rotating secrets

| Secret                                 | How                                                                                                          | Effect                                 |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------- |
| Database password                      | change in PostgreSQL and in `DATABASE_URL`, restart API                                                      | none for users                         |
| `CSRF_SECRET`, JWT keys                | change in the environment, restart API                                                                       | everyone signs in again                |
| VAPID keys                             | new pair, restart API                                                                                        | doctors must allow notifications again |
| `LRMS_ENCRYPTION_KEY`, `LRMS_HMAC_KEY` | do not change on a live system without a re-encryption plan; stored personal details would become unreadable | —                                      |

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
