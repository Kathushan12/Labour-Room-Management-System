import {
  AdmissionStatus,
  CarePlanState,
  FHR_OBSERVATION_DUE_MINUTES,
  ObservationIntervalPlan,
  ObservationIntervals,
  SECOND_STAGE_CERVICAL_DILATION_CM,
  VitalSign,
  VitalSignReminderDto,
} from '@lrms/shared';

const ACTIVE_LABOUR_PLANS = new Set<CarePlanState>([
  CarePlanState.NORMAL_DELIVERY,
  CarePlanState.EMERGENCY_CESAREAN,
]);

function wardSetting(plan: CarePlanState, intervals: ObservationIntervals | null | undefined) {
  return intervals?.[plan as ObservationIntervalPlan];
}

// The latest assessment that recorded dilatation decides; assessments are oldest first.
export function isSecondStageOfLabour(
  labourAssessments: { cervicalDilationCm: number | null }[],
): boolean {
  const latest = [...labourAssessments].reverse().find((a) => a.cervicalDilationCm != null);
  return latest != null && Number(latest.cervicalDilationCm) >= SECOND_STAGE_CERVICAL_DILATION_CM;
}

// REQ-5.8 applies unless the ward has set its own FHR interval for the care plan (SRS App. C item 3).
export function fhrDueAfterMinutes(
  plan: CarePlanState,
  intervals: ObservationIntervals | null | undefined,
  secondStage = false,
): number | null {
  const setting = wardSetting(plan, intervals);
  if (secondStage && setting?.fetalHeartRateSecondStageMinutes != null) {
    return setting.fetalHeartRateSecondStageMinutes;
  }
  const fromWard = setting?.fetalHeartRateMinutes;
  if (fromWard != null) return fromWard;
  return ACTIVE_LABOUR_PLANS.has(plan) ? FHR_OBSERVATION_DUE_MINUTES : null;
}

// No built-in interval: a maternal vitals reminder exists only when the ward has set one.
export function maternalVitalsDueAfterMinutes(
  plan: CarePlanState,
  intervals: ObservationIntervals | null | undefined,
): number | null {
  return wardSetting(plan, intervals)?.maternalVitalsMinutes ?? null;
}

// Reminder only; it never raises an alert or escalation (REQ-5.5).
export function isObservationDue(
  admission: { status: AdmissionStatus; admittedAt: Date },
  dueAfterMinutes: number | null,
  lastRecordedAt: string | null,
  now: number = Date.now(),
): boolean {
  if (dueAfterMinutes === null || admission.status !== AdmissionStatus.ADMITTED) return false;
  const since = lastRecordedAt ? new Date(lastRecordedAt) : admission.admittedAt;
  return now - since.getTime() >= dueAfterMinutes * 60 * 1000;
}

// Blood pressure, pulse, temperature, breathing or oxygen; a glucose-only entry is not a vitals check.
export function hasMaternalVitals(obs: {
  systolicBp: number | null;
  diastolicBp: number | null;
  pulseRateBpm: number | null;
  temperatureCelsius: number | null;
  respiratoryRate: number | null;
  oxygenSaturationPercent: number | null;
}): boolean {
  return [
    obs.systolicBp,
    obs.diastolicBp,
    obs.pulseRateBpm,
    obs.temperatureCelsius,
    obs.respiratoryRate,
    obs.oxygenSaturationPercent,
  ].some((v) => v !== null && v !== undefined);
}

type MaternalVitalsRecord = Parameters<typeof hasMaternalVitals>[0] & {
  observationTimestamp: string;
};

const VITAL_SIGNS: {
  vitalSign: VitalSign;
  interval: 'pulseMinutes' | 'bloodPressureMinutes' | 'temperatureMinutes';
  recorded: (obs: MaternalVitalsRecord) => boolean;
}[] = [
  { vitalSign: 'PULSE', interval: 'pulseMinutes', recorded: (o) => o.pulseRateBpm != null },
  {
    vitalSign: 'BLOOD_PRESSURE',
    interval: 'bloodPressureMinutes',
    recorded: (o) => o.systolicBp != null || o.diastolicBp != null,
  },
  {
    vitalSign: 'TEMPERATURE',
    interval: 'temperatureMinutes',
    recorded: (o) => o.temperatureCelsius != null,
  },
];

// Only vital signs with a ward interval get a reminder; maternal observations are oldest first.
export function vitalSignReminders(
  admission: { status: AdmissionStatus; admittedAt: Date; currentCarePlan: CarePlanState },
  intervals: ObservationIntervals | null | undefined,
  maternal: MaternalVitalsRecord[],
  now: number = Date.now(),
): VitalSignReminderDto[] {
  const setting = wardSetting(admission.currentCarePlan, intervals);
  const reminders: VitalSignReminderDto[] = [];
  for (const { vitalSign, interval, recorded } of VITAL_SIGNS) {
    const dueAfterMinutes = setting?.[interval];
    if (dueAfterMinutes == null) continue;
    const last = [...maternal].reverse().find(recorded);
    const lastRecordedAt = last ? last.observationTimestamp : null;
    reminders.push({
      vitalSign,
      dueAfterMinutes,
      lastRecordedAt,
      due: isObservationDue(admission, dueAfterMinutes, lastRecordedAt, now),
    });
  }
  return reminders;
}
