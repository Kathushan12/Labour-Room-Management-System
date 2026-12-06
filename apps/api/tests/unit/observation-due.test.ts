import { describe, expect, it } from 'vitest';
import { AdmissionStatus, CarePlanState, FHR_OBSERVATION_DUE_MINUTES } from '@lrms/shared';
import {
  fhrDueAfterMinutes,
  hasMaternalVitals,
  isObservationDue,
  isSecondStageOfLabour,
  maternalVitalsDueAfterMinutes,
  vitalSignReminders,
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

  it('stays in the first stage until the latest recorded dilatation is 10 cm', () => {
    expect(isSecondStageOfLabour([])).toBe(false);
    expect(isSecondStageOfLabour([{ cervicalDilationCm: 6 }])).toBe(false);
    expect(isSecondStageOfLabour([{ cervicalDilationCm: 6 }, { cervicalDilationCm: 10 }])).toBe(
      true,
    );
    // An assessment without dilatation does not move the stage back.
    expect(isSecondStageOfLabour([{ cervicalDilationCm: 10 }, { cervicalDilationCm: null }])).toBe(
      true,
    );
  });

  it('uses the second-stage fetal heart rate interval only when the ward has set one', () => {
    const intervals = {
      [CarePlanState.NORMAL_DELIVERY]: {
        fetalHeartRateMinutes: 15,
        maternalVitalsMinutes: null,
        fetalHeartRateSecondStageMinutes: 5,
      },
      [CarePlanState.EMERGENCY_CESAREAN]: {
        fetalHeartRateMinutes: 20,
        maternalVitalsMinutes: null,
      },
    };
    expect(fhrDueAfterMinutes(CarePlanState.NORMAL_DELIVERY, intervals, false)).toBe(15);
    expect(fhrDueAfterMinutes(CarePlanState.NORMAL_DELIVERY, intervals, true)).toBe(5);
    expect(fhrDueAfterMinutes(CarePlanState.EMERGENCY_CESAREAN, intervals, true)).toBe(20);
    expect(fhrDueAfterMinutes(CarePlanState.NORMAL_DELIVERY, {}, true)).toBe(
      FHR_OBSERVATION_DUE_MINUTES,
    );
  });

  describe('separate vital sign intervals', () => {
    const none = {
      systolicBp: null,
      diastolicBp: null,
      pulseRateBpm: null,
      temperatureCelsius: null,
      respiratoryRate: null,
      oxygenSaturationPercent: null,
    };
    const labour = { ...admitted, currentCarePlan: CarePlanState.NORMAL_DELIVERY };

    it('has no reminder for any vital sign while the ward has set nothing', () => {
      expect(vitalSignReminders(labour, {}, [], NOW)).toEqual([]);
      expect(
        vitalSignReminders(
          labour,
          { NORMAL_DELIVERY: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: 60 } },
          [],
          NOW,
        ),
      ).toEqual([]);
    });

    it('tracks pulse, blood pressure and temperature each against its own last reading', () => {
      const intervals = {
        NORMAL_DELIVERY: {
          fetalHeartRateMinutes: null,
          maternalVitalsMinutes: null,
          pulseMinutes: 60,
          bloodPressureMinutes: 240,
          temperatureMinutes: 240,
        },
      };
      const maternal = [
        { ...none, temperatureCelsius: 36.9, observationTimestamp: minutesAgo(300) },
        { ...none, systolicBp: 120, diastolicBp: 80, observationTimestamp: minutesAgo(200) },
        { ...none, pulseRateBpm: 84, observationTimestamp: minutesAgo(90) },
      ];
      expect(vitalSignReminders(labour, intervals, maternal, NOW)).toEqual([
        { vitalSign: 'PULSE', dueAfterMinutes: 60, lastRecordedAt: minutesAgo(90), due: true },
        {
          vitalSign: 'BLOOD_PRESSURE',
          dueAfterMinutes: 240,
          lastRecordedAt: minutesAgo(200),
          due: false,
        },
        {
          vitalSign: 'TEMPERATURE',
          dueAfterMinutes: 240,
          lastRecordedAt: minutesAgo(300),
          due: true,
        },
      ]);
    });

    it('is not due for a discharged mother or another care plan', () => {
      const intervals = {
        NORMAL_DELIVERY: {
          fetalHeartRateMinutes: null,
          maternalVitalsMinutes: null,
          pulseMinutes: 60,
        },
      };
      expect(
        vitalSignReminders({ ...labour, status: AdmissionStatus.DISCHARGED }, intervals, [], NOW)[0]
          .due,
      ).toBe(false);
      expect(
        vitalSignReminders(
          { ...labour, currentCarePlan: CarePlanState.PLANNED_CESAREAN },
          intervals,
          [],
          NOW,
        ),
      ).toEqual([]);
    });
  });
});
