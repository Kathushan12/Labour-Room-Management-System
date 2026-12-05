import { describe, expect, it } from 'vitest';
import { OBSERVATION_HIGHLIGHT as H } from '@lrms/shared';
import {
  fetalHighlights,
  maternalHighlights,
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
