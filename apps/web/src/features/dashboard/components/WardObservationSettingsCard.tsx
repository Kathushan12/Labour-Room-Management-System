import React, { useEffect, useState } from 'react';
import { OBSERVATION_LIMITS, WardDto } from '@lrms/shared';
import { SectionCard } from '../../../components/shared/HeadersAndCards.js';
import { Button } from '../../../components/ui/button.js';
import { Input } from '../../../components/ui/input.js';
import { Label } from '../../../components/ui/label.js';
import { updateWard } from '../../../services/wards.api.js';

const { min: GLUCOSE_MIN, max: GLUCOSE_MAX } = OBSERVATION_LIMITS.bloodGlucoseMmolL;

const asText = (value: number | null) => (value === null ? '' : String(value));

// Blank means "off". Returns undefined for anything the server would refuse.
function parseLimit(text: string): number | null | undefined {
  if (text.trim() === '') return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value < GLUCOSE_MIN || value > GLUCOSE_MAX) return undefined;
  if (Math.abs(value * 10 - Math.round(value * 10)) > 1e-9) return undefined;
  return value;
}

// SRS Appendix C item 2. No default numbers: the ward enters its own after confirming them.
export const WardObservationSettingsCard: React.FC<{ ward: WardDto }> = ({ ward }) => {
  const [saved, setSaved] = useState({
    low: ward.glucoseHighlightLowMmolL,
    high: ward.glucoseHighlightHighMmolL,
  });
  const [low, setLow] = useState(asText(ward.glucoseHighlightLowMmolL));
  const [high, setHigh] = useState(asText(ward.glucoseHighlightHighMmolL));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setSaved({ low: ward.glucoseHighlightLowMmolL, high: ward.glucoseHighlightHighMmolL });
    setLow(asText(ward.glucoseHighlightLowMmolL));
    setHigh(asText(ward.glucoseHighlightHighMmolL));
  }, [ward.id, ward.glucoseHighlightLowMmolL, ward.glucoseHighlightHighMmolL]);

  const lowValue = parseLimit(low);
  const highValue = parseLimit(high);
  let error: string | null = null;
  if (lowValue === undefined || highValue === undefined) {
    error = `Enter a number from ${GLUCOSE_MIN} to ${GLUCOSE_MAX} with at most one decimal place, or leave it blank.`;
  } else if (lowValue !== null && highValue !== null && lowValue >= highValue) {
    error = 'The lower limit must be below the upper limit.';
  }
  const changed = lowValue !== saved.low || highValue !== saved.high;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (error || lowValue === undefined || highValue === undefined) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await updateWard(ward.id, {
        glucoseHighlightLowMmolL: lowValue,
        glucoseHighlightHighMmolL: highValue,
      });
      if (res.success && res.data) {
        setSaved({
          low: res.data.glucoseHighlightLowMmolL,
          high: res.data.glucoseHighlightHighMmolL,
        });
        setMessage({
          kind: 'ok',
          text:
            lowValue === null && highValue === null
              ? 'Saved. Glucose is not highlighted.'
              : 'Saved. Glucose outside this range is highlighted on observations.',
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

  const limitInput = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="flex-1 min-w-[8rem]">
      <Label htmlFor={id} className="text-xs font-semibold text-slate-700">
        {label}
      </Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={GLUCOSE_MIN}
        max={GLUCOSE_MAX}
        step={0.1}
        placeholder="Off"
        value={value}
        onChange={(e) => {
          set(e.target.value);
          setMessage(null);
        }}
        aria-invalid={Boolean(error)}
        aria-describedby="glucose-range-help"
        className="mt-1 h-11 text-sm"
      />
    </div>
  );

  return (
    <SectionCard
      title="Observation Settings"
      description={`${ward.name}: values set by the ward, not by the system`}
    >
      <form onSubmit={handleSubmit} className="space-y-3 text-xs">
        <p className="rounded border border-amber-300 bg-amber-50 p-2 text-[11px] font-semibold text-amber-900">
          Confirm with ward staff before entering or changing these numbers.
        </p>
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold text-slate-800">
            Blood glucose highlight range (mmol/L)
          </legend>
          <div className="flex flex-wrap items-end gap-2">
            {limitInput('glucose-low', 'Lower limit', low, setLow)}
            {limitInput('glucose-high', 'Upper limit', high, setHigh)}
          </div>
          <p id="glucose-range-help" className="text-[11px] text-slate-600">
            Readings below the lower or above the upper limit are marked on observations. mg/dL
            readings are converted. Leave both blank for no glucose highlight.
            {error && <span className="block text-red-700">{error}</span>}
          </p>
        </fieldset>
        <Button
          type="submit"
          className="h-11 text-xs"
          disabled={saving || Boolean(error) || !changed}
        >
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
