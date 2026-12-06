import React, { useEffect, useState } from 'react';
import {
  CarePlanState,
  FHR_OBSERVATION_DUE_MINUTES,
  OBSERVATION_INTERVAL_FIELDS,
  OBSERVATION_INTERVAL_MINUTES,
  OBSERVATION_INTERVAL_PLANS,
  OBSERVATION_LIMITS,
  OBSERVATION_SETTINGS_NOTE_MAX_LENGTH,
  ObservationIntervalPlan,
  ObservationIntervals,
  ObservationIntervalSetting,
  WardDto,
} from '@lrms/shared';
import { SectionCard } from '../../../components/shared/HeadersAndCards.js';
import { Button } from '../../../components/ui/button.js';
import { Input } from '../../../components/ui/input.js';
import { Label } from '../../../components/ui/label.js';
import { updateWard } from '../../../services/wards.api.js';

const { min: GLUCOSE_MIN, max: GLUCOSE_MAX } = OBSERVATION_LIMITS.bloodGlucoseMmolL;
const { min: MINUTES_MIN, max: MINUTES_MAX } = OBSERVATION_INTERVAL_MINUTES;

const PLAN_LABELS: Record<ObservationIntervalPlan, string> = {
  [CarePlanState.OBSERVATION_20PLUS]: 'Observation (≥20 weeks)',
  [CarePlanState.NORMAL_DELIVERY]: 'Normal delivery',
  [CarePlanState.PLANNED_CESAREAN]: 'Planned cesarean',
  [CarePlanState.EMERGENCY_CESAREAN]: 'Emergency cesarean',
};

type IntervalField = (typeof OBSERVATION_INTERVAL_FIELDS)[number];
type IntervalText = Record<ObservationIntervalPlan, Record<IntervalField, string>>;

const FIELD_LABELS: Record<IntervalField, string> = {
  fetalHeartRateMinutes: 'Fetal heart rate',
  fetalHeartRateSecondStageMinutes: 'Fetal heart rate, second stage',
  maternalVitalsMinutes: 'Any maternal vital sign',
  pulseMinutes: 'Pulse',
  bloodPressureMinutes: 'Blood pressure',
  temperatureMinutes: 'Temperature',
};

const asText = (value: number | null | undefined) => (value == null ? '' : String(value));

function intervalText(intervals: ObservationIntervals): IntervalText {
  const out = {} as IntervalText;
  for (const plan of OBSERVATION_INTERVAL_PLANS) {
    const row = {} as Record<IntervalField, string>;
    for (const field of OBSERVATION_INTERVAL_FIELDS) row[field] = asText(intervals[plan]?.[field]);
    out[plan] = row;
  }
  return out;
}

// Blank means "off". Each returns undefined for anything the server would refuse.
function parseLimit(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < GLUCOSE_MIN || value > GLUCOSE_MAX) return undefined;
  if (Math.abs(value * 10 - Math.round(value * 10)) > 1e-9) return undefined;
  return value;
}

function parseMinutes(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  const value = Number(text);
  if (!Number.isInteger(value) || value < MINUTES_MIN || value > MINUTES_MAX) return undefined;
  return value;
}

// Plans with nothing set are left out, matching what the server stores.
function toIntervals(text: IntervalText): ObservationIntervals | undefined {
  const out: ObservationIntervals = {};
  for (const plan of OBSERVATION_INTERVAL_PLANS) {
    const setting: ObservationIntervalSetting = {
      fetalHeartRateMinutes: null,
      maternalVitalsMinutes: null,
    };
    for (const field of OBSERVATION_INTERVAL_FIELDS) {
      const minutes = parseMinutes(text[plan][field]);
      if (minutes === undefined) return undefined;
      setting[field] = minutes;
    }
    if (OBSERVATION_INTERVAL_FIELDS.some((field) => setting[field] !== null)) out[plan] = setting;
  }
  return out;
}

const sameIntervals = (a: ObservationIntervals, b: ObservationIntervals) =>
  OBSERVATION_INTERVAL_PLANS.every((plan) =>
    OBSERVATION_INTERVAL_FIELDS.every(
      (field) => (a[plan]?.[field] ?? null) === (b[plan]?.[field] ?? null),
    ),
  );

// SRS Appendix C items 2 and 3. No default numbers: the ward enters its own after confirming them.
export const WardObservationSettingsCard: React.FC<{ ward: WardDto }> = ({ ward }) => {
  const [saved, setSaved] = useState({
    low: ward.glucoseHighlightLowMmolL,
    high: ward.glucoseHighlightHighMmolL,
    intervals: ward.observationIntervals ?? {},
    note: ward.observationSettingsNote ?? '',
  });
  const [low, setLow] = useState(asText(ward.glucoseHighlightLowMmolL));
  const [high, setHigh] = useState(asText(ward.glucoseHighlightHighMmolL));
  const [intervals, setIntervals] = useState(intervalText(ward.observationIntervals ?? {}));
  const [note, setNote] = useState(ward.observationSettingsNote ?? '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    const fromWard = ward.observationIntervals ?? {};
    setSaved({
      low: ward.glucoseHighlightLowMmolL,
      high: ward.glucoseHighlightHighMmolL,
      intervals: fromWard,
      note: ward.observationSettingsNote ?? '',
    });
    setLow(asText(ward.glucoseHighlightLowMmolL));
    setHigh(asText(ward.glucoseHighlightHighMmolL));
    setIntervals(intervalText(fromWard));
    setNote(ward.observationSettingsNote ?? '');
  }, [
    ward.id,
    ward.glucoseHighlightLowMmolL,
    ward.glucoseHighlightHighMmolL,
    ward.observationIntervals,
    ward.observationSettingsNote,
  ]);

  const lowValue = parseLimit(low);
  const highValue = parseLimit(high);
  let glucoseError: string | null = null;
  if (lowValue === undefined || highValue === undefined) {
    glucoseError = `Enter a number from ${GLUCOSE_MIN} to ${GLUCOSE_MAX} with at most one decimal place, or leave it blank.`;
  } else if (lowValue !== null && highValue !== null && lowValue >= highValue) {
    glucoseError = 'The lower limit must be below the upper limit.';
  }
  const intervalValue = toIntervals(intervals);
  const intervalError =
    intervalValue === undefined
      ? `Enter whole minutes from ${MINUTES_MIN} to ${MINUTES_MAX}, or leave it blank.`
      : null;
  const invalid = Boolean(glucoseError || intervalError);
  const changed =
    lowValue !== saved.low ||
    highValue !== saved.high ||
    note.trim() !== saved.note ||
    (intervalValue !== undefined && !sameIntervals(intervalValue, saved.intervals));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (invalid || lowValue === undefined || highValue === undefined || !intervalValue) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await updateWard(ward.id, {
        glucoseHighlightLowMmolL: lowValue,
        glucoseHighlightHighMmolL: highValue,
        observationIntervals: intervalValue,
        observationSettingsNote: note.trim() === '' ? null : note.trim(),
      });
      if (res.success && res.data) {
        setSaved({
          low: res.data.glucoseHighlightLowMmolL,
          high: res.data.glucoseHighlightHighMmolL,
          intervals: res.data.observationIntervals ?? {},
          note: res.data.observationSettingsNote ?? '',
        });
        setMessage({
          kind: 'ok',
          text: 'Saved. Staff see the new settings on their next refresh.',
        });
      } else {
        setMessage({ kind: 'error', text: res.error?.message || 'Could not save the settings.' });
      }
    } catch {
      setMessage({ kind: 'error', text: 'Could not connect. Try again.' });
    } finally {
      setSaving(false);
    }
  };

  const numberInput = (
    id: string,
    label: string,
    value: string,
    onChange: (v: string) => void,
    options: { step: number; min: number; max: number; describedBy: string; error: boolean },
  ) => (
    <div className="flex-1 min-w-[8rem]">
      <Label htmlFor={id} className="text-xs font-semibold text-slate-700">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode={options.step < 1 ? 'decimal' : 'numeric'}
        min={options.min}
        max={options.max}
        step={options.step}
        placeholder="Off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setMessage(null);
        }}
        aria-invalid={options.error}
        aria-describedby={options.describedBy}
        className="mt-1 h-11 text-sm"
      />
    </div>
  );

  const setInterval = (plan: ObservationIntervalPlan, field: IntervalField) => (v: string) =>
    setIntervals((prev) => ({ ...prev, [plan]: { ...prev[plan], [field]: v } }));

  return (
    <SectionCard
      title="Observation Settings"
      description={`${ward.name}: values set by the ward, not by the system`}
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        <p className="rounded border border-amber-300 bg-amber-50 p-2 text-[11px] font-semibold text-amber-900">
          Confirm with ward staff before entering or changing these numbers.
        </p>

        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-800">
            Blood glucose highlight range (mmol/L)
          </legend>
          <div className="flex flex-wrap items-end gap-2">
            {numberInput('glucose-low', 'Lower limit', low, setLow, {
              step: 0.1,
              min: GLUCOSE_MIN,
              max: GLUCOSE_MAX,
              describedBy: 'glucose-range-help',
              error: Boolean(glucoseError),
            })}
            {numberInput('glucose-high', 'Upper limit', high, setHigh, {
              step: 0.1,
              min: GLUCOSE_MIN,
              max: GLUCOSE_MAX,
              describedBy: 'glucose-range-help',
              error: Boolean(glucoseError),
            })}
          </div>
          <p id="glucose-range-help" className="text-[11px] text-slate-600">
            Readings below the lower or above the upper limit are marked on observations. mg/dL
            readings are converted. Leave both blank for no glucose highlight.
            {glucoseError && <span className="block text-red-700">{glucoseError}</span>}
          </p>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-xs font-semibold text-slate-800">
            Observation intervals (minutes)
          </legend>
          {OBSERVATION_INTERVAL_PLANS.map((plan) => (
            <div key={plan} className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-700">{PLAN_LABELS[plan]}</p>
              <div className="flex flex-wrap items-end gap-2">
                {OBSERVATION_INTERVAL_FIELDS.map((field) => (
                  <React.Fragment key={field}>
                    {numberInput(
                      `interval-${plan}-${field}`,
                      FIELD_LABELS[field],
                      intervals[plan][field],
                      setInterval(plan, field),
                      {
                        step: 1,
                        min: MINUTES_MIN,
                        max: MINUTES_MAX,
                        describedBy: 'interval-help',
                        error: Boolean(intervalError),
                      },
                    )}
                  </React.Fragment>
                ))}
              </div>
            </div>
          ))}
          <p id="interval-help" className="text-[11px] text-slate-600">
            &quot;Observation due&quot; shows on the patient&apos;s observations when nothing was
            recorded for this long. Maternal vital signs: blank means no reminder. Fetal heart rate:
            blank keeps the SRS rule ({FHR_OBSERVATION_DUE_MINUTES} minutes in normal delivery and
            emergency cesarean, none otherwise). The second-stage interval applies once the latest
            labour assessment records full dilatation (10 cm).
            {intervalError && <span className="block text-red-700">{intervalError}</span>}
          </p>
        </fieldset>

        <div>
          <Label
            htmlFor="observation-settings-note"
            className="text-xs font-semibold text-slate-800"
          >
            Source and status of these settings
          </Label>
          <Input
            id="observation-settings-note"
            value={note}
            maxLength={OBSERVATION_SETTINGS_NOTE_MAX_LENGTH}
            placeholder="e.g. confirmed by ward staff on ..."
            onChange={(e) => {
              setNote(e.target.value);
              setMessage(null);
            }}
            className="mt-1 h-11 text-sm"
          />
          <p className="mt-1 text-[11px] text-slate-600">
            Shown to nurses and doctors with the observation reminders.
          </p>
        </div>

        <Button type="submit" className="h-11 text-xs" disabled={saving || invalid || !changed}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
        {message && (
          <p
            role="status"
            className={
              message.kind === 'ok' ? 'text-[11px] text-emerald-700' : 'text-[11px] text-red-700'
            }
          >
            {message.text}
          </p>
        )}
      </form>
    </SectionCard>
  );
};
