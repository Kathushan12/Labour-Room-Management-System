# Handover document

What is handed over to Colombo South Teaching Hospital, Ward 18, and what the hospital and the
maintainer need to do next. Draft until the hospital names its contacts.

## 1. What is delivered

| Item                                      | Where                                                           |
| ----------------------------------------- | --------------------------------------------------------------- |
| Source code                               | GitHub repository (`main` branch and release tags)              |
| Installation and deployment guide         | `documentation/installation.md`                                 |
| Operations runbook                        | `documentation/runbook.md`                                      |
| Downtime (paper) procedure                | `documentation/downtime-procedure.md`                           |
| User guide (nurse, doctor, administrator) | `USER_GUIDE.md`                                                 |
| Quick reference cards                     | `documentation/quick-reference.md`                              |
| Training plan                             | `documentation/training-plan.md`                                |
| Architecture and developer guide          | `documentation/architecture.md`                                 |
| API reference                             | `API_REFERENCE.md`                                              |
| Test report and traceability matrix       | `documentation/test-report.md`, `documentation/traceability.md` |
| Hazard log (draft)                        | `documentation/hazard-log.md`                                   |
| Privacy and security summary              | `documentation/privacy-security.md`                             |
| Release notes                             | `documentation/release-notes.md`                                |

## 2. Access to transfer

| What                                                                                    | From                             | To                              | Done |
| --------------------------------------------------------------------------------------- | -------------------------------- | ------------------------------- | ---- |
| GitHub repository ownership or admin rights                                             | project team                     | hospital maintainer             |      |
| Server or hosting account                                                               | — (not chosen yet)               | hospital IT                     |      |
| Domain name and HTTPS certificate                                                       | —                                | hospital IT                     |      |
| Production secrets (`LRMS_ENCRYPTION_KEY`, `LRMS_HMAC_KEY`, JWT, VAPID, CSRF, database) | created on the server at install | hospital IT, sealed backup copy |      |
| First administrator account                                                             | created at install               | ward administrator              |      |

No real patient data, production secret or real staff password is in the repository.

## 3. People (to be named)

| Role                                  | Name                                                                                                               | Contact |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------- |
| Hospital sponsor (consultant)         |                                                                                                                    |         |
| Ward product owner (sister in charge) |                                                                                                                    |         |
| Clinical safety lead                  |                                                                                                                    |         |
| Maintainer                            |                                                                                                                    |         |
| Hospital IT / network                 |                                                                                                                    |         |
| Project team (CO2307 Group 07)        | Thilan Pramuditha (frontend, testing), Kathushan T. (backend), Aeroshika T. and Inthusha M. (SRS, database design) |         |

## 4. Open items before go-live

1. Hosting decision and HTTPS setup (needed for locked-phone alerts and phone install).
2. Hazard workshop and clinical safety sign-off (`hazard-log.md`).
3. Ward decisions recorded as change requests: bed board pathway vs care plan; report alert
   target 180 s vs ward timeout 120 s; which fields start blank.
4. Load and soak test, device matrix on ward PCs and doctors' phones, security scan,
   backup-restore drill.
5. Usability sessions with 3–5 staff; training; pilot plan with paper in parallel.
6. Data processing agreement, privacy notice wording, retention and breach procedure.

## 5. Support during the pilot

Faults are reported to the maintainer with the time, the screen, what was done and the request ID
if one is shown. Critical faults (alerts not arriving, cannot sign in, data wrong): switch to the
paper procedure at once, then call the maintainer.
