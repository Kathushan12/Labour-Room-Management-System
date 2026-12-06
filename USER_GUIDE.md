# LRMS user guide

For the staff of Ward 18 (Labour Room), Colombo South Teaching Hospital, Kalubowila.

LRMS is used alongside the paper BHT, not instead of it. Times are shown in Sri Lanka time, 24-hour
clock. Every clinical screen shows the patient's **Admission Ref ID** (for example `LR-2612-0001`)
and **bed** together; check both before you record anything.

Contents:

1. [Signing in](#1-signing-in)
2. [The screen](#2-the-screen)
3. [Nurse / midwife](#3-nurse--midwife)
4. [Doctor](#4-doctor)
5. [Ward administrator](#5-ward-administrator)
6. [If something goes wrong](#6-if-something-goes-wrong)

## 1. Signing in

1. Open LRMS on the ward PC or your phone. On a phone you can install it from the browser menu
   ("Add to Home screen" or "Install app").
2. Enter your username (for example `nurse.fernando`, `dr.perera`) and password.
3. On your first sign-in you must set your own password. It must be at least 15 characters.
4. After 5 wrong passwords the account locks for 15 minutes.
5. You are signed out after 60 minutes without activity, and after 12 hours in any case. Sign out
   with the arrow at the top right when you leave a shared PC.

Accounts are created only by the ward administrator. There is no self-registration.

## 2. The screen

- **Top bar:** your name and role, the connection status, help, notifications and sign out.
  - **Live** (green): updates arrive instantly.
  - **Reconnecting** / **Offline**: the screen may be out of date. Do not rely on it for alerts;
    use the phone until it shows Live again.
- **Menu:** on a PC it is on the left; on a phone it is the bar at the bottom (Dashboard,
  Admissions, Bed Board, Alerts, More).
- Statuses always use a colour **and** a word, so you never need to rely on colour alone.
- Actions that matter (escalation, discharge, ending access) ask you to confirm first.

## 3. Nurse / midwife

### Admit a mother (rapid triage)

1. Go to **Admissions & Triage** and press **Rapid Triage Admission**.
2. Choose the care pathway: Normal Delivery, Planned Cesarean or 20+ Weeks Observation.
3. Enter the gestation in weeks (20 to 44).
4. Pick a **free bed** and the **attending doctor**.
5. Tick each risk flag that applies, or tick **"Confirmed: None of the listed clinical risk flags
   apply"**. One of the two is required.
6. Name, NIC and phone are optional. They are stored encrypted and are never shown on the bed
   board or in reports.
7. Press **Submit Rapid Triage**. The new Admission Ref ID is shown; write it on the BHT.

If another nurse took the bed a moment earlier, LRMS keeps what you typed and asks you to pick
another free bed.

### Record observations

1. Open the patient from **Admissions & Triage** and choose the **Observations & Partograph** tab.
2. Pick the sub-tab: **Maternal Vitals**, **Fetal Monitoring**, **Labour Progress** or
   **Contractions**.
3. Press the record button (for example **Record Maternal Vitals**), fill the values and save.
4. Impossible values are refused. Values outside the ward's alert ranges are highlighted; act on
   them as you would on paper.
5. A saved entry is never edited. To correct a mistake, record a correction; both stay in the
   history.
6. A yellow "Observation due" note means no fetal heart rate has been recorded in the last 30
   minutes.

The **WHO Partograph** sub-tab draws the labour chart from these entries.

### Escalate to the doctor

1. Open the patient, tab **Care Plan, Escalation & Emergency Response**.
2. Press **Trigger Escalation**, choose the reason, add a short note if useful, and confirm.
3. The alert goes to the attending doctor. Watch the steps on the escalation:
   **Dispatched → Delivered → Acknowledged**, each with its time.
4. If the doctor has not acknowledged in time (3 minutes by default), the screen shows that the
   alert timed out with the doctor's phone number. **Phone the doctor.**

Escalation is only possible while the patient is admitted.

### Delivery, newborn and postpartum care

On the **Delivery, Newborn & Postpartum** tab:

1. **Record Delivery Event**: time, mode, blood loss, placenta, perineum and location.
2. **Register Infant** for each baby: birth time, sex, weight and outcome.
3. **Record Apgar** at 1 and 5 minutes (and at 10, 15 or 20 minutes if needed): tap one score for each of the five
   signs. The total is calculated for you.
4. **Postpartum Care** for each baby and **Add Maternal Check** for the mother.
5. The doctor finalises the delivery record and discharges the baby.

### Discharge the mother and clean the bed

1. On the Delivery tab press **Discharge / Transfer**, fill the summary, condition and
   destination, and confirm.
2. The bed moves to **Cleaning** on the **Bed Board**.
3. Press **Start Cleaning**, then **Mark Cleaned** when it is ready. The bed becomes
   **Available**.

Once a patient is discharged, her record stays readable but no new care plan, escalation,
emergency or surgical review can be started on it. An open care plan can then only be closed
(**Close Plan**: completed or cancelled).

## 4. Doctor

### Your patients

The dashboard and **Admissions & Triage** list the patients you are attending. Open one to see the
same tabs as the nurse.

### Acknowledge an alert

When a nurse escalates one of your patients, your phone or PC shows a **full red screen** with the
Ref ID, bed, reason and risk flags, and plays a tone.

1. Read it and press **Acknowledge**. The nurse sees the time at once.
2. If you closed the app or lost signal, the alert comes back when you open LRMS again, until you
   acknowledge it.
3. Allow notifications when LRMS asks, so the alert can wake your phone.

### Reverse an escalation

If the emergency cesarean is no longer needed (for example the CTG recovered):

1. On the escalation press **Details & Timeline**.
2. Under **Reverse escalation (doctor)** enter the reason, press **Reverse Escalation**, then
   **Confirm Reversal**.
3. The patient returns to her previous care plan and the escalation shows **REVERSED** with your
   name, time and reason. Only a doctor can do this.

### Care plans, surgical reviews and deliveries

- **Draft Care Plan** / **Formulate Care Plan** to write the plan; review it when due.
- **Request Surgical Review** to record the caesarean decision and theatre readiness.
- **Finalize Delivery** after checking the delivery record; **Discharge Baby** for each newborn.

### A patient who is not yours

If you must treat a patient you are not assigned to, open her record and press
**Request emergency access**. Give the reason. Access lasts a limited time and is recorded in the
audit log.

## 5. Ward administrator

The administrator manages the ward but **cannot see patient names or clinical details**.

### Beds (Bed Board)

- **Add Bed**: enter the bed number. The ward's bed capacity limits how many beds can exist.
- Mark a bed **Out of Service** for repair, with a reason, and back to working afterwards. An
  occupied bed cannot be taken out of service.

### Staff accounts (Staff Accounts)

1. **Provision Staff Account**: full name, username, role, staff ID, registration body and
   number, email and phone. Use the dotted username format: `nurse.surname`, `dr.surname`,
   `admin.csth`.
2. A **temporary password** is shown once. Give it to the person privately, then press
   **I Have Communicated It Securely — Close**. They must set their own password at first sign-in.
3. **Edit**, **Role**, the key button (reissue a temporary password) and **Deactivate** are on
   each row. Deactivating keeps the person's history.
4. **Ward 18 Clinical Staff Roster** tab: **Assign Clinician to Ward 18** so a doctor or nurse
   can be put on shifts and receive patients; **End Assignment** when they leave the ward.

### Shifts (Duty Roster & Shifts)

1. **Schedule Shift**: type, start and end time.
2. **Assign Clinician** to add ward staff to a shift. Staff already on that shift are not offered
   again, and overlapping shifts are refused.
3. Staff record handovers on the shift. Only the doctor or nurse named as incoming can
   acknowledge a handover.

### Alert timeout, reports and audit

- The **alert timeout** card on the dashboard sets how long LRMS waits for a doctor's
  acknowledgement before warning the ward (default 180 seconds, the same 3-minute target the alert report uses).
- The **Observation Settings** card holds numbers the ward decides. **Confirm them with ward staff
  first.** Blood glucose highlight range: enter a lower and upper limit in mmol/L; readings outside
  it are marked on the observation list. Leave both blank to switch the highlight off (the default).
  Observation intervals: minutes per care plan for fetal heart rate and maternal vital signs. When
  nothing was recorded for that long, the patient's observations show "Observation due". Maternal
  vitals left blank: no reminder. Fetal heart rate left blank: the standard 30 minutes in normal
  delivery and emergency cesarean.
- **Reports & Analytics**: admissions, bed use, length of stay, cleaning times and alert response
  times, without patient identities. **Export CSV** or print.
- **Security Audit Logs**: sign-ins, account changes, emergency access, care-plan changes, alerts
  and discharges. Entries cannot be edited.

## 6. If something goes wrong

| Problem                                   | What to do                                                                       |
| :---------------------------------------- | :------------------------------------------------------------------------------- |
| Top bar shows Offline or Reconnecting     | Check Wi-Fi or mobile data. Phone the doctor for anything urgent.                |
| Account locked                            | Wait 15 minutes, or ask the ward administrator.                                  |
| Forgot password                           | Ask the ward administrator to reset it; you get a new temporary password.        |
| No free bed in the triage form            | Check the Bed Board for beds waiting for cleaning; mark them cleaned when ready. |
| Doctor has not acknowledged               | Phone the doctor on the number shown. Do not wait for the app.                   |
| A value was saved wrongly                 | Record a correction; never re-enter it as a new reading without the correction.  |
| Anything that looks wrong with the system | Tell the ward administrator, and continue on paper.                              |

Clinical thresholds, alert timing and observation intervals in LRMS must be confirmed by Ward 18
staff before clinical use.
