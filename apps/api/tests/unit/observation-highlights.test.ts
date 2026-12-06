import { describe, expect, it } from 'vitest';
import { GlucoseUnit, OBSERVATION_HIGHLIGHT as H } from '@lrms/shared';
import {
  fetalHighlights,
  glucoseHighlights,
  maternalHighlights,
  wardGlucoseRange,
} from '../../src/modules/clinical-observations/observation-highlights.js';

const vitals = (over: Partial<Parameters<typeof maternalHighlights>[0]>) => ({
  systolicBp: null,
  diastolicBp: null,
  pulseRateBpm: null,
  ...over,
});

describe('maternalHighlights (REQ-5.4)', () => {
  it('marks nothing when no vitals were recorded', () => {
    expect(maternalHighlights(vitals({}))).toEqual([]);
  });

  it('marks blood pressure from the threshold value itself', () => {
    expect(maternalHighlights(vitals({ systolicBp: H.systolicHigh - 1 }))).toEqual([]);
    expect(maternalHighlights(vitals({ systolicBp: H.systolicHigh }))).toEqual(['SYSTOLIC_HIGH']);
    expect(maternalHighlights(vitals({ diastolicBp: H.diastolicHigh - 1 }))).toEqual([]);
    expect(maternalHighlights(vitals({ diastolicBp: H.diastolicHigh }))).toEqual([
      'DIASTOLIC_HIGH',
    ]);
  });

  it('marks a pulse below the low limit or at the high limit', () => {
    expect(maternalHighlights(vitals({ pulseRateBpm: H.pulseLow - 1 }))).toEqual(['PULSE_LOW']);
    expect(maternalHighlights(vitals({ pulseRateBpm: H.pulseLow }))).toEqual([]);
    expect(maternalHighlights(vitals({ pulseRateBpm: H.pulseHigh - 1 }))).toEqual([]);
    expect(maternalHighlights(vitals({ pulseRateBpm: H.pulseHigh }))).toEqual(['PULSE_HIGH']);
  });

  it('reports every marker that applies', () => {
    expect(
      maternalHighlights({ systolicBp: 160, diastolicBp: 110, pulseRateBpm: H.pulseHigh }),
    ).toEqual(['SYSTOLIC_HIGH', 'DIASTOLIC_HIGH', 'PULSE_HIGH']);
  });
});

describe('fetalHighlights (REQ-5.5)', () => {
  it.each([
    [null, []],
    [H.fetalHeartRateLow - 1, ['FHR_LOW']],
    [H.fetalHeartRateLow, []],
    [H.fetalHeartRateHigh - 1, []],
    [H.fetalHeartRateHigh, ['FHR_HIGH']],
  ])('FHR %s gives %j', (fetalHeartRateBpm, expected) => {
    expect(fetalHighlights({ fetalHeartRateBpm })).toEqual(expected);
  });
});

describe('glucoseHighlights (SRS Appendix C item 2)', () => {
  const mmol = (value: number) => ({
    bloodGlucoseValue: value,
    bloodGlucoseUnit: GlucoseUnit.MMOL_L,
  });

  it('marks nothing while the ward has no range', () => {
    expect(
      wardGlucoseRange({ glucoseHighlightLowMmolL: null, glucoseHighlightHighMmolL: null }),
    ).toBeNull();
    expect(glucoseHighlights(mmol(1), null)).toEqual([]);
    expect(glucoseHighlights(mmol(40), null)).toEqual([]);
  });

  it('marks values outside the ward range, not values on a limit', () => {
    const range = wardGlucoseRange({
      glucoseHighlightLowMmolL: '4.0',
      glucoseHighlightHighMmolL: '9.0',
    });
    expect(range).toEqual({ lowMmolL: 4, highMmolL: 9 });
    expect(glucoseHighlights(mmol(3.9), range)).toEqual(['GLUCOSE_LOW']);
    expect(glucoseHighlights(mmol(4), range)).toEqual([]);
    expect(glucoseHighlights(mmol(9), range)).toEqual([]);
    expect(glucoseHighlights(mmol(9.1), range)).toEqual(['GLUCOSE_HIGH']);
  });

  it('checks only the limit that is set', () => {
    const highOnly = { lowMmolL: null, highMmolL: 9 };
    expect(glucoseHighlights(mmol(1), highOnly)).toEqual([]);
    expect(glucoseHighlights(mmol(12), highOnly)).toEqual(['GLUCOSE_HIGH']);
  });

  it('compares mg/dL readings after converting them to mmol/L', () => {
    const range = { lowMmolL: 4, highMmolL: 9 };
    const mgdl = (value: number) => ({
      bloodGlucoseValue: value,
      bloodGlucoseUnit: GlucoseUnit.MG_DL,
    });
    expect(glucoseHighlights(mgdl(70), range)).toEqual(['GLUCOSE_LOW']);
    expect(glucoseHighlights(mgdl(100), range)).toEqual([]);
    expect(glucoseHighlights(mgdl(180), range)).toEqual(['GLUCOSE_HIGH']);
  });

  it('ignores an entry without glucose', () => {
    expect(
      glucoseHighlights(
        { bloodGlucoseValue: null, bloodGlucoseUnit: null },
        { lowMmolL: 4, highMmolL: 9 },
      ),
    ).toEqual([]);
  });
});
