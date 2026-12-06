import {
  AdmissionStatus,
  CarePlanState,
  FHR_OBSERVATION_DUE_MINUTES,
  ObservationIntervalPlan,
  ObservationIntervals,
} from '@lrms/shared';

const ACTIVE_LABOUR_PLANS = new Set<CarePlanState>([
  CarePlanState.NORMAL_DELIVERY,
  CarePlanState.EMERGENCY_CESAREAN,
]);

function wardSetting(plan: CarePlanState, intervals: ObservationIntervals | null | undefined) {
  return intervals?.[plan as ObservationIntervalPlan];
}

// REQ-5.8 applies unless the ward has set its own FHR interval for the care plan (SRS App. C item 3).
export function fhrDueAfterMinutes(
  plan: CarePlanState,
  intervals: ObservationIntervals | null | undefined,
): number | null {
  const fromWard = wardSetting(plan, intervals)?.fetalHeartRateMinutes;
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
