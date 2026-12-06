import { describe, expect, it } from 'vitest';
import { AdmissionCategory, EscalationReason, RiskFlagKey } from '@lrms/shared';
import {
  createTriageSchema,
  updateAdmissionRiskFlagsSchema,
} from '../../src/modules/admissions/admission.schemas.js';
import { createEscalationSchema } from '../../src/modules/clinical-care/clinical-care.schemas.js';
import { updateWardSchema } from '../../src/modules/wards/ward.schemas.js';

const BED_ID = '7c9a665d-b0a6-42db-8bce-b24b13767136';
const DOCTOR_ID = 'f3a07cc8-c6bc-4592-a94a-364b86421350';

const triage = (over: Record<string, unknown> = {}) => ({
  admissionCategory: AdmissionCategory.NORMAL_DELIVERY,
  gestationWeeks: 38,
  bedId: BED_ID,
  attendingDoctorId: DOCTOR_ID,
  ...over,
});

const messages = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.error?.issues.map((i) => i.message) ?? [];

describe('admission request checks', () => {
  it('accepts a minimal admission and fills the defaults', () => {
    const result = createTriageSchema.safeParse(triage());
    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      riskFlagKeys: [],
      noListedRiskFlagsConfirmed: false,
      linkExistingPatient: false,
    });
  });

  it('accepts a note for only some of the risk flags', () => {
    const body = {
      riskFlagKeys: [RiskFlagKey.HYPERTENSION],
      riskFlagNotes: { [RiskFlagKey.HYPERTENSION]: 'On labetalol' },
    };
    expect(createTriageSchema.safeParse(triage(body)).success).toBe(true);
    expect(updateAdmissionRiskFlagsSchema.safeParse(body).success).toBe(true);
  });

  it('refuses a note for an unknown risk flag', () => {
    const result = updateAdmissionRiskFlagsSchema.safeParse({
      riskFlagKeys: [],
      riskFlagNotes: { NOT_A_FLAG: 'x' },
    });
    expect(result.success).toBe(false);
  });

  it('keeps the ward-facing messages for missing and out-of-range values', () => {
    expect(messages(createTriageSchema.safeParse(triage({ gestationWeeks: undefined })))).toEqual([
      'Gestation (weeks) is required',
    ]);
    expect(messages(createTriageSchema.safeParse(triage({ gestationWeeks: 19 })))).toEqual([
      'Gestation must be between 20 and 44 weeks',
    ]);
    expect(messages(createTriageSchema.safeParse(triage({ bedId: undefined })))).toEqual([
      'Select a bed',
    ]);
    expect(
      messages(createTriageSchema.safeParse(triage({ admissionCategory: 'EMERGENCY' }))),
    ).toEqual(['Care pathway must be NORMAL_DELIVERY, PLANNED_CESAREAN or OBSERVATION_20PLUS']);
  });

  it('refuses fields the form does not send', () => {
    expect(createTriageSchema.safeParse(triage({ extra: true })).success).toBe(false);
  });
});

describe('escalation request checks', () => {
  it('accepts a reason on its own', () => {
    expect(
      createEscalationSchema.safeParse({ reason: EscalationReason.FETAL_DISTRESS }).success,
    ).toBe(true);
  });

  it('explains an unknown reason', () => {
    expect(messages(createEscalationSchema.safeParse({ reason: 'BORED' }))).toEqual([
      'Reason must be FETAL_DISTRESS, FAILURE_TO_PROGRESS, MATERNAL_COMPLICATION or OTHER',
    ]);
  });
});

describe('ward glucose range checks', () => {
  it('accepts a limit with one decimal place, or null to switch it off', () => {
    expect(
      updateWardSchema.safeParse({ glucoseHighlightLowMmolL: 4.1, glucoseHighlightHighMmolL: null })
        .success,
    ).toBe(true);
  });

  it('refuses more than one decimal place and values that cannot be measured', () => {
    expect(messages(updateWardSchema.safeParse({ glucoseHighlightLowMmolL: 4.15 }))).toEqual([
      'Use at most one decimal place',
    ]);
    expect(messages(updateWardSchema.safeParse({ glucoseHighlightHighMmolL: 80 }))).toEqual([
      'Glucose limit cannot exceed 50 mmol/L',
    ]);
  });
});

describe('ward observation interval checks', () => {
  it('accepts whole minutes per care plan, with null for no interval', () => {
    expect(
      updateWardSchema.safeParse({
        observationIntervals: {
          NORMAL_DELIVERY: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: null },
        },
      }).success,
    ).toBe(true);
  });

  it('accepts separate intervals per vital sign and for the second stage, and a source note', () => {
    const parsed = updateWardSchema.safeParse({
      observationIntervals: {
        NORMAL_DELIVERY: {
          fetalHeartRateMinutes: 15,
          maternalVitalsMinutes: null,
          fetalHeartRateSecondStageMinutes: 5,
          pulseMinutes: 60,
          bloodPressureMinutes: 240,
          temperatureMinutes: 240,
        },
      },
      observationSettingsNote: '  provisional, confirm with ward staff ',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.observationSettingsNote).toBe('provisional, confirm with ward staff');
    expect(updateWardSchema.parse({ observationSettingsNote: '  ' }).observationSettingsNote).toBe(
      null,
    );
  });

  it('refuses an unknown interval key and an over-long note', () => {
    expect(
      updateWardSchema.safeParse({
        observationIntervals: {
          NORMAL_DELIVERY: {
            fetalHeartRateMinutes: 15,
            maternalVitalsMinutes: null,
            respirationMinutes: 240,
          },
        },
      }).success,
    ).toBe(false);
    expect(updateWardSchema.safeParse({ observationSettingsNote: 'x'.repeat(201) }).success).toBe(
      false,
    );
  });

  it('refuses a care plan without observations and intervals out of bounds', () => {
    expect(
      updateWardSchema.safeParse({
        observationIntervals: {
          DISCHARGED: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: null },
        },
      }).success,
    ).toBe(false);
    expect(
      messages(
        updateWardSchema.safeParse({
          observationIntervals: {
            NORMAL_DELIVERY: { fetalHeartRateMinutes: 2, maternalVitalsMinutes: 7.5 },
          },
        }),
      ),
    ).toEqual([
      'Interval must be at least 5 minutes',
      'Interval must be a whole number of minutes',
    ]);
  });
});
