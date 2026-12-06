# User acceptance test plan (Ward 18)

Purpose: Ward 18 staff confirm that LRMS does what the SRS (12 November 2026) asks, before any
pilot. Each scenario is run by a member of staff in the role shown, on the test system, and marked
Pass or Fail.

## Before the session

- Test system only (test database, never the live one). Made-up patients only; no real names, NIC
  or phone numbers.
- Test accounts: one administrator, two nurses, two doctors (one on a phone). The team gives out
  the temporary passwords on the day.
- Devices: one ward PC (1366 px or wider) showing the bed board, one phone per doctor with the app
  installed, one phone or tablet for a nurse.
- Ward settings in place: alert timeout, glucose range and observation intervals as on the sign-off
  sheet (`ward-signoff.md`). Values marked provisional are tested as entered and confirmed there.
- One member of the team records times, problems and screenshots; staff do the clicking.

Result: **P** pass, **F** fail (write what happened in Notes), **N/A** not run.

## Nurse

| ID    | Scenario                                                                                                                                         | Expected result                                                                                                                                                          | REQ                      | P/F | Tester | Notes |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ | --- | ------ | ----- |
| U-N01 | Sign in on the ward PC. Read the privacy notice. Sign out.                                                                                       | Sign-in works with username and password; top bar shows name, role and "Live"; no self-registration link.                                                                | 1.1, 1.11                |     |        |       |
| U-N02 | Admit a mother filling in only pathway, gestation, risk flags, bed and attending doctor.                                                         | Saved; Ref ID `LR-YYMM-NNNN`; bed shows Occupied on the open bed board within 2 s; risk flags on the board; no name on the board.                                        | 3.1–3.4, 3.9, 3.12, 2.7  |     |        |       |
| U-N03 | Try gestation 19 and 45 weeks.                                                                                                                   | Refused with a clear message.                                                                                                                                            | 3.8                      |     |        |       |
| U-N04 | Two nurses admit to the same bed at the same moment.                                                                                             | One admission is saved; the other nurse keeps her form and is shown the free beds.                                                                                       | 3.10, 3.11, PER-7        |     |        |       |
| U-N05 | Assign a second nurse; change the attending doctor.                                                                                              | Only active accounts of the right role are listed; the new doctor sees the mother in "My patients".                                                                      | 4.1–4.3                  |     |        |       |
| U-N06 | Record BP, pulse, glucose, FHR and amniotic fluid. Then try an empty entry and a pulse of 300.                                                   | Saved and shown latest first; empty entry and impossible value refused.                                                                                                  | 5.1–5.3, 5.7             |     |        |       |
| U-N07 | Record FHR 100, BP 150/95, glucose 3.5 mmol/L and glucose 140 mg/dL.                                                                             | Each is highlighted with symbol and text ("Glucose below/above ward range"); no alert is sent.                                                                           | 5.4, 5.5, SAF-6          |     |        |       |
| U-N08 | Correct a saved observation with a reason.                                                                                                       | The original stays; the correction is shown linked to it with name, time and reason.                                                                                     | 5.6                      |     |        |       |
| U-N09 | Leave a normal-delivery patient without FHR or pulse entries past the ward intervals; record full dilatation (10 cm) and watch the FHR reminder. | "Observation due" shows for FHR and each vital sign; the FHR reminder says "(second stage)" after 10 cm; the settings source note is shown.                              | 5.8, App. C              |     |        |       |
| U-N10 | Escalate to emergency cesarean with a reason. Read the confirmation.                                                                             | Confirmation shows Ref ID and bed; one confirm; plan changes and alert shows Dispatched, then Delivered, then Acknowledged on the nurse screen and the board within 2 s. | 6.1–6.4, 7.1, 7.9, SAF-4 |     |        |       |
| U-N11 | Try to escalate the same mother again.                                                                                                           | Refused; the current alert and its state are shown.                                                                                                                      | 6.5                      |     |        |       |
| U-N12 | Escalate while the doctor's phone is switched off; wait for the alert timeout.                                                                   | After the timeout the board and nurse screen show "call doctor" with the doctor's phone number.                                                                          | 7.6, 7.7                 |     |        |       |
| U-N13 | Record delivery (mode and time) and discharge with a destination.                                                                                | Plan Delivered; admission closed and read-only; bed goes to Cleaning.                                                                                                    | 8.1–8.4                  |     |        |       |
| U-N14 | Mark the bed cleaned.                                                                                                                            | Bed Available on every open board within 2 s.                                                                                                                            | 2.5, 2.7                 |     |        |       |
| U-N15 | Unplug the ward PC network for 30 s, then reconnect.                                                                                             | "Offline" banner and inputs disabled; "Reconnecting", then "Live"; missed changes shown within 5 s.                                                                      | SAF-3, PER-6             |     |        |       |
| U-N16 | Open a patient not assigned to you.                                                                                                              | Refused; no clinical change possible.                                                                                                                                    | 1.7, SEC-4               |     |        |       |

## Doctor

| ID    | Scenario                                                                                 | Expected result                                                                                                     | REQ        | P/F | Tester | Notes |
| ----- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------- | --- | ------ | ----- |
| U-D01 | Sign in on the phone; open "My patients".                                                | Only assigned patients, each with Ref ID and bed; layout fits the phone without sideways scrolling.                 | 4.4        |     |        |       |
| U-D02 | Nurse escalates one of your patients while the app is open.                              | Full-screen alert with sound, Ref ID, bed, risk flags and reason; nurse sees Delivered.                             | 7.2–7.4    |     |        |       |
| U-D03 | Tap Acknowledge once.                                                                    | Nurse screen and board show Acknowledged with time within 2 s.                                                      | 7.5, 7.9   |     |        |       |
| U-D04 | Put the phone in flight mode, let the nurse escalate, switch flight mode off after 20 s. | The alert arrives within 5 s of reconnecting.                                                                       | 7.6, PER-6 |     |        |       |
| U-D05 | Reverse an escalation with a reason. Then sign in as a nurse and try the same.           | Doctor: reversed, reason saved. Nurse: no reverse option.                                                           | 6.6        |     |        |       |
| U-D06 | Open a patient you are not assigned to using emergency access with a reason.             | Access granted after the reason; the access appears in the audit log.                                               | 1.8, 9.6   |     |        |       |
| U-D07 | Correct an observation on a discharged admission. Then try as a nurse.                   | Doctor: correction saved as a linked entry. Nurse: refused.                                                         | 8.4, 5.6   |     |        |       |
| U-D08 | Open the partograph of a mother with cervical dilatation entries from 4 cm.              | Dilatation plotted; WHO alert and action lines shown as described on the sign-off sheet; lines can be switched off. | App. C     |     |        |       |

## Administrator

| ID    | Scenario                                                                                                                      | Expected result                                                                                                                             | REQ              | P/F | Tester | Notes |
| ----- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --- | ------ | ----- |
| U-A01 | Create a nurse account; note the temporary password; sign in as that nurse and change it (try a 10-character password first). | Temporary password shown once; password under 15 characters refused.                                                                        | 1.3, 1.6         |     |        |       |
| U-A02 | Deactivate an account that is signed in on a phone.                                                                           | That phone is signed out within 5 s; reactivation works.                                                                                    | 1.6, 1.9         |     |        |       |
| U-A03 | Enter a wrong password 5 times for a test account.                                                                            | Account locked for 15 minutes; message does not say whether the username exists.                                                            | 1.4              |     |        |       |
| U-A04 | Add a bed with a new code, then with an existing code.                                                                        | New bed appears on the board; duplicate code refused.                                                                                       | 2.1              |     |        |       |
| U-A05 | Set a free bed out of service with a reason and restore it; try the same on an occupied bed.                                  | Free bed: Out of service, then back. Occupied bed: refused.                                                                                 | 2.2–2.4          |     |        |       |
| U-A06 | Check the board counts.                                                                                                       | Total, functioning, occupied and available match the beds.                                                                                  | 2.6              |     |        |       |
| U-A07 | Change the alert timeout to 20 s and 700 s, then back to the signed-off value.                                                | 20 and 700 refused (30–600 s allowed); saved value shown and logged.                                                                        | 7.8              |     |        |       |
| U-A08 | Open the glucose range and observation interval settings; check them against the sign-off sheet.                              | Values and the source note match the sheet.                                                                                                 | 5.4, 5.8, App. C |     |        |       |
| U-A09 | Try to open a patient record or change an observation.                                                                        | No names, NIC, phone or clinical edits available.                                                                                           | 1.10             |     |        |       |
| U-A10 | Open each report for this month; export CSV and PDF; print the PDF on A4.                                                     | Admissions by pathway, occupancy, length of stay, cleaning time, alert counts and times; no personal details; A4 print with no cut columns. | 9.1–9.5          |     |        |       |
| U-A11 | Open the audit log.                                                                                                           | Sign-ins, settings changes, escalations and emergency access are listed; entries cannot be edited.                                          | 9.6              |     |        |       |

## All roles

| ID    | Scenario                                                               | Expected result                                                                                                                  | REQ           | P/F | Tester | Notes |
| ----- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------- | --- | ------ | ----- |
| U-X01 | Use each main screen on a phone (390 px) and on the ward PC (1366 px). | Phone: one column, buttons easy to tap. PC: several columns. Ref ID and bed on every clinical screen; status in colour and text. | UI 3.1, SAF-6 |     |        |       |
| U-X02 | Open help on each screen.                                              | Help explains the screen.                                                                                                        | —             |     |        |       |
| U-X03 | Leave the app idle for 60 minutes.                                     | Signed out; signing in again returns to work.                                                                                    | 1.5           |     |        |       |
| U-X04 | Cause an error (for example open a deleted link).                      | A plain message, no technical details.                                                                                           | SEC-8         |     |        |       |

## Sign-off

| Role                    | Name | Signature | Date | Result (accepted / accepted with fixes / not accepted) |
| ----------------------- | ---- | --------- | ---- | ------------------------------------------------------ |
| Ward sister / in-charge |      |           |      |                                                        |
| Consultant / doctor     |      |           |      |                                                        |
| Nursing officer         |      |           |      |                                                        |
| System administrator    |      |           |      |                                                        |
| Project supervisor      |      |           |      |                                                        |

Failed scenarios are listed with the fix and retest date in `test-report.md`.
