import type { OBSERVATION_INTERVAL_PLANS } from '../constants/index.js';

export type ObservationIntervalPlan = (typeof OBSERVATION_INTERVAL_PLANS)[number];

// Minutes after which a reminder shows; null = no ward interval for that observation.
export interface ObservationIntervalSetting {
  fetalHeartRateMinutes: number | null;
  maternalVitalsMinutes: number | null;
}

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
