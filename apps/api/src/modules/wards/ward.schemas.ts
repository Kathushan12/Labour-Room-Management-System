import { z } from 'zod';
import {
  OBSERVATION_INTERVAL_MINUTES,
  OBSERVATION_INTERVAL_PLANS,
  OBSERVATION_LIMITS,
  OBSERVATION_SETTINGS_NOTE_MAX_LENGTH,
} from '@lrms/shared';

const { min: GLUCOSE_MIN, max: GLUCOSE_MAX } = OBSERVATION_LIMITS.bloodGlucoseMmolL;

// One decimal place, inside the possible range; null switches the limit off.
const glucoseLimitSchema = z
  .number()
  .min(GLUCOSE_MIN, `Glucose limit must be at least ${GLUCOSE_MIN} mmol/L`)
  .max(GLUCOSE_MAX, `Glucose limit cannot exceed ${GLUCOSE_MAX} mmol/L`)
  .refine((v) => Math.abs(v * 10 - Math.round(v * 10)) < 1e-9, 'Use at most one decimal place')
  .nullable()
  .optional();

const intervalMinutesSchema = z
  .number()
  .int('Interval must be a whole number of minutes')
  .min(
    OBSERVATION_INTERVAL_MINUTES.min,
    `Interval must be at least ${OBSERVATION_INTERVAL_MINUTES.min} minutes`,
  )
  .max(
    OBSERVATION_INTERVAL_MINUTES.max,
    `Interval cannot exceed ${OBSERVATION_INTERVAL_MINUTES.max} minutes`,
  )
  .nullable();

// The first two keys predate the others and stay required so older clients keep working.
const observationIntervalsSchema = z.partialRecord(
  z.enum(OBSERVATION_INTERVAL_PLANS, { error: 'Unknown care plan for an observation interval' }),
  z
    .object({
      fetalHeartRateMinutes: intervalMinutesSchema,
      maternalVitalsMinutes: intervalMinutesSchema,
      fetalHeartRateSecondStageMinutes: intervalMinutesSchema.optional(),
      pulseMinutes: intervalMinutesSchema.optional(),
      bloodPressureMinutes: intervalMinutesSchema.optional(),
      temperatureMinutes: intervalMinutesSchema.optional(),
    })
    .strict(),
);

const observationSettingsNoteSchema = z
  .string()
  .trim()
  .max(
    OBSERVATION_SETTINGS_NOTE_MAX_LENGTH,
    `Note cannot exceed ${OBSERVATION_SETTINGS_NOTE_MAX_LENGTH} characters`,
  )
  .transform((v) => (v === '' ? null : v))
  .nullable()
  .optional();

export const wardIdParamSchema = z
  .object({
    id: z.string().uuid('Invalid ward UUID format'),
  })
  .strict();

export const createWardSchema = z
  .object({
    name: z.string().trim().min(2, 'Ward name must be at least 2 characters').max(100),
    code: z
      .string()
      .trim()
      .min(2, 'Ward code must be at least 2 characters')
      .max(20)
      .regex(
        /^[A-Z0-9-_]+$/,
        'Ward code must contain only uppercase alphanumeric characters, dashes, and underscores',
      ),
    totalPhysicalBeds: z
      .number()
      .int('Total physical beds must be an integer')
      .min(1, 'Ward must have at least 1 physical bed')
      .max(200, 'Ward cannot exceed 200 beds'),
  })
  .strict();

export const updateWardSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    totalPhysicalBeds: z
      .number()
      .int()
      .min(1, 'Ward must have at least 1 physical bed')
      .max(200)
      .optional(),
    isActive: z.boolean().optional(),
    alertTimeoutSeconds: z
      .number()
      .int('Alert timeout must be a whole number of seconds')
      .min(30, 'Alert timeout must be at least 30 seconds')
      .max(600, 'Alert timeout cannot exceed 600 seconds')
      .optional(),
    glucoseHighlightLowMmolL: glucoseLimitSchema,
    glucoseHighlightHighMmolL: glucoseLimitSchema,
    observationIntervals: observationIntervalsSchema.optional(),
    observationSettingsNote: observationSettingsNoteSchema,
  })
  .strict();
