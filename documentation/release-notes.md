# Release notes

## 0.1.0 – 6 December 2026 (pilot candidate)

First complete version for review by the supervisor and Ward 18.

### What it does

- Sign-in for nurses, doctors and the ward administrator, with lockout, idle and session limits.
- Bed board with live status, risk flags, cleaning and out-of-service beds.
- Rapid admission (pathway, gestation, risk flags, bed, doctor; name, NIC and phone optional).
- Observations with impossible values refused and abnormal values highlighted; partograph;
  corrections as linked entries; "observation due" reminder.
- Escalation to the attending doctor with one confirmation; full-screen alert on the doctor's
  device; Dispatched → Delivered → Acknowledged with times; resend every 15 s; "call doctor"
  warning after the timeout (default 180 s, set by the administrator).
- Care plans, surgical review, emergency response and doctor emergency access (audited).
- Delivery, newborn, Apgar, postpartum checks, discharge and bed turnover.
- Shifts, ward rosters, care teams and shift handover.
- Notifications, phone push (needs HTTPS hosting), installable phone app, offline banner.
- De-identified reports with CSV export and print view; audit log.

### Changed since the mid-project demo

- Closed admissions are read-only for care plans and surgical reviews too.
- Clinical notes hidden from the administrator's audit view.
- Handover only to another clinician, acknowledged only by that person.
- Reference numbers from database sequences (no duplicates under load).
- Report export: escaped print view, Colombo times, correct custom date ranges.
- Postpartum check now records respiratory rate and fundal height.
- "Access denied" shown correctly on the patient screen.
- Sign-in gives the same answer for an unknown user and a wrong password.
- New `TRUST_PROXY` setting for running behind a reverse proxy.
- Faster start-up: each page loads on first visit.

### Fixed in the final check

- After discharge the patient screen no longer offers new observations or escalation; a doctor
  can still correct an entry (REQ-8.4). The server already refused these.
- The administrator's menu no longer links to the observation pages they cannot open.
- Bed reports: occupancy for the current month or week counts only the time already passed, the
  daily trend is labelled by Colombo day and stops at today (REQ-9.2).
- The partograph's reference-line switch is a full-size touch target on phones.

### Upgrade steps

Run `pnpm --filter @lrms/api db:migrate` (adds the reference-number sequences), then restart.

### Known issues

See `test-report.md` section 5.
