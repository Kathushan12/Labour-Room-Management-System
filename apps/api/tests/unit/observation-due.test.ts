import { describe, expect, it } from 'vitest';
import { AdmissionStatus, CarePlanState, FHR_OBSERVATION_DUE_MINUTES } from '@lrms/shared';
import {
  fhrDueAfterMinutes,
  hasMaternalVitals,
  isObservationDue,
  maternalVitalsDueAfterMinutes,
} from '../../src/modules/clinical-observations/observation-due.js';

const NOW = new Date('2026-12-06T10:00:00Z').getTime();
const minutesAgo = (m: number) => new Date(NOW - m * 60 * 1000).toISOString();
const admitted = { status: AdmissionStatus.ADMITTED, admittedAt: new Date(minutesAgo(600)) };

describe('observation intervals (REQ-5.8, SRS Appendix C item 3)', () => {
  it('keeps the SRS fetal heart rate rule while the ward has set nothing', () => {
    expect(fhrDueAfterMinutes(CarePlanState.NORMAL_DELIVERY, {})).toBe(FHR_OBSERVATION_DUE_MINUTES);
    expect(fhrDueAfterMinutes(CarePlanState.EMERGENCY_CESAREAN, null)).toBe(
      FHR_OBSERVATION_DUE_MINUTES,
    );
    expect(fhrDueAfterMinutes(CarePlanState.OBSERVATION_20PLUS, {})).toBeNull();
    expect(fhrDueAfterMinutes(CarePlanState.DELIVERED, {})).toBeNull();
  });

  it('uses the ward interval for the current care plan when one is set', () => {
    const intervals = {
      [CarePlanState.NORMAL_DELIVERY]: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: null },
      [CarePlanState.OBSERVATION_20PLUS]: {
        fetalHeartRateMinutes: 240,
        maternalVitalsMinutes: 120,
      },
    };
    expect(fhrDueAfterMinutes(CarePlanState.NORMAL_DELIVERY, intervals)).toBe(15);
    expect(fhrDueAfterMinutes(CarePlanState.OBSERVATION_20PLUS, intervals)).toBe(240);
    expect(maternalVitalsDueAfterMinutes(CarePlanState.OBSERVATION_20PLUS, intervals)).toBe(120);
  });

  it('has no maternal vitals reminder unless the ward has set one', () => {
    expect(maternalVitalsDueAfterMinutes(CarePlanState.NORMAL_DELIVERY, {})).toBeNull();
    expect(
      maternalVitalsDueAfterMinutes(CarePlanState.NORMAL_DELIVERY, {
        [CarePlanState.NORMAL_DELIVERY]: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: null },
      }),
    ).toBeNull();
  });

  it('is due once the interval has passed since the last entry, or since admission', () => {
    expect(isObservationDue(admitted, 60, minutesAgo(59), NOW)).toBe(false);
    expect(isObservationDue(admitted, 60, minutesAgo(60), NOW)).toBe(true);
    expect(isObservationDue(admitted, 60, null, NOW)).toBe(true);
    expect(
      isObservationDue({ ...admitted, admittedAt: new Date(minutesAgo(10)) }, 60, null, NOW),
    ).toBe(false);
  });

  it('is never due without an interval or after the admission has closed', () => {
    expect(isObservationDue(admitted, null, null, NOW)).toBe(false);
    expect(
      isObservationDue({ ...admitted, status: AdmissionStatus.DISCHARGED }, 60, null, NOW),
    ).toBe(false);
  });

  it('counts blood pressure, pulse, temperature, breathing or oxygen as vitals, not glucose alone', () => {
    const none = {
      systolicBp: null,
      diastolicBp: null,
      pulseRateBpm: null,
      temperatureCelsius: null,
      respiratoryRate: null,
      oxygenSaturationPercent: null,
    };
    expect(hasMaternalVitals(none)).toBe(false);
    expect(hasMaternalVitals({ ...none, pulseRateBpm: 88 })).toBe(true);
    expect(hasMaternalVitals({ ...none, temperatureCelsius: 36.8 })).toBe(true);
  });
});
