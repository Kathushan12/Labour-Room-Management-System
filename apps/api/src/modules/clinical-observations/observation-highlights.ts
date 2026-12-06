import {
  GLUCOSE_MG_DL_PER_MMOL_L,
  GlucoseUnit,
  OBSERVATION_HIGHLIGHT as H,
  ObservationHighlight,
} from '@lrms/shared';

// REQ-5.4 / REQ-5.5: markers are for display only and never raise an alert or escalation.
export function maternalHighlights(obs: {
  systolicBp: number | null;
  diastolicBp: number | null;
  pulseRateBpm: number | null;
}): ObservationHighlight[] {
  const out: ObservationHighlight[] = [];
  if (obs.systolicBp != null && obs.systolicBp >= H.systolicHigh) out.push('SYSTOLIC_HIGH');
  if (obs.diastolicBp != null && obs.diastolicBp >= H.diastolicHigh) out.push('DIASTOLIC_HIGH');
  if (obs.pulseRateBpm != null && obs.pulseRateBpm < H.pulseLow) out.push('PULSE_LOW');
  if (obs.pulseRateBpm != null && obs.pulseRateBpm >= H.pulseHigh) out.push('PULSE_HIGH');
  return out;
}

export function fetalHighlights(obs: { fetalHeartRateBpm: number | null }): ObservationHighlight[] {
  if (obs.fetalHeartRateBpm == null) return [];
  if (obs.fetalHeartRateBpm < H.fetalHeartRateLow) return ['FHR_LOW'];
  if (obs.fetalHeartRateBpm >= H.fetalHeartRateHigh) return ['FHR_HIGH'];
  return [];
}

export interface GlucoseRange {
  lowMmolL: number | null;
  highMmolL: number | null;
}

export function wardGlucoseRange(
  ward: {
    glucoseHighlightLowMmolL: string | number | null;
    glucoseHighlightHighMmolL: string | number | null;
  } | null,
): GlucoseRange | null {
  const toNumber = (v: string | number | null | undefined) => (v == null ? null : Number(v));
  const lowMmolL = toNumber(ward?.glucoseHighlightLowMmolL);
  const highMmolL = toNumber(ward?.glucoseHighlightHighMmolL);
  return lowMmolL === null && highMmolL === null ? null : { lowMmolL, highMmolL };
}

// SRS Appendix C item 2: only the limits the ward has set are checked; none set means no marker.
export function glucoseHighlights(
  obs: { bloodGlucoseValue: number | null; bloodGlucoseUnit: GlucoseUnit | null },
  range: GlucoseRange | null,
): ObservationHighlight[] {
  if (obs.bloodGlucoseValue == null || !range) return [];
  const mmolL =
    obs.bloodGlucoseUnit === GlucoseUnit.MG_DL
      ? obs.bloodGlucoseValue / GLUCOSE_MG_DL_PER_MMOL_L
      : obs.bloodGlucoseValue;
  if (range.lowMmolL != null && mmolL < range.lowMmolL) return ['GLUCOSE_LOW'];
  if (range.highMmolL != null && mmolL > range.highMmolL) return ['GLUCOSE_HIGH'];
  return [];
}
