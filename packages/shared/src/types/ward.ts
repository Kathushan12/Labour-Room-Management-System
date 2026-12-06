import type { OBSERVATION_INTERVAL_PLANS } from '../constants/index.js';

export type ObservationIntervalPlan = (typeof OBSERVATION_INTERVAL_PLANS)[number];

// Minutes after which a reminder shows; null or missing = no ward interval for that observation.
export interface ObservationIntervalSetting {
  // Whole labour, or the first stage when a second-stage interval is also set.
  fetalHeartRateMinutes: number | null;
  // Any maternal vital sign.
  maternalVitalsMinutes: number | null;
  // From full cervical dilatation (10 cm) on the latest labour assessment.
  fetalHeartRateSecondStageMinutes?: number | null;
  pulseMinutes?: number | null;
  bloodPressureMinutes?: number | null;
  temperatureMinutes?: number | null;
}

export type ObservationIntervalField = keyof ObservationIntervalSetting;

export type ObservationIntervals = Partial<
  Record<ObservationIntervalPlan, ObservationIntervalSetting>
>;

export interface WardDto {
  id: string;
  name: string;
  code: string;
  totalPhysicalBeds: number;
  isActive: boolean;
  alertTimeoutSeconds: number;
  // Ward-set blood glucose range in mmol/L; values outside it are highlighted. Null = no highlight.
  glucoseHighlightLowMmolL: number | null;
  glucoseHighlightHighMmolL: number | null;
  observationIntervals: ObservationIntervals;
  // Where the glucose range and intervals came from and whether they are confirmed.
  observationSettingsNote: string | null;
  registeredBedsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateWardRequest {
  name: string;
  code: string;
  totalPhysicalBeds: number;
}

export interface UpdateWardRequest {
  name?: string;
  totalPhysicalBeds?: number;
  isActive?: boolean;
  alertTimeoutSeconds?: number;
  glucoseHighlightLowMmolL?: number | null;
  glucoseHighlightHighMmolL?: number | null;
  // Replaces the whole set; a plan left out has no ward interval.
  observationIntervals?: ObservationIntervals;
  observationSettingsNote?: string | null;
}

export interface WardSummaryDto {
  id: string;
  name: string;
  code: string;
  totalPhysicalBeds: number;
  isActive: boolean;
  registeredBedsCount: number;
  functioningBedsCount: number;
  availableBedsCount: number;
  occupiedBedsCount: number;
  cleaningBedsCount: number;
  outOfServiceBedsCount: number;
}
