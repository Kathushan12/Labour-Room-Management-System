import React, { useState } from 'react';
import {
  BladderStatus,
  CreatePostpartumMaternalAssessmentInput,
  LochiaAmount,
  LochiaType,
  MaternalReviewStatus,
  UterineTone,
} from '@lrms/shared';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog.js';
import { Button } from '../../../components/ui/button.js';
import { Input } from '../../../components/ui/input.js';
import { Label } from '../../../components/ui/label.js';
import { Activity, AlertCircle, Loader2 } from 'lucide-react';

export const BLADDER_STATUS_LABELS: Record<BladderStatus, string> = {
  [BladderStatus.VOIDED_NORMAL]: 'Voided normally',
  [BladderStatus.CATHETER_IN_SITU]: 'Catheter in situ',
  [BladderStatus.DISTENDED_UNABLE_TO_VOID]: 'Distended / unable to void',
};

interface MaternalPostpartumModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: CreatePostpartumMaternalAssessmentInput) => Promise<void>;
  patientLabel?: string;
}

export const MaternalPostpartumModal: React.FC<MaternalPostpartumModalProps> = ({
  open,
  onOpenChange,
  onSubmit,
  patientLabel,
}) => {
  const [systolicBp, setSystolicBp] = useState<string>('');
  const [diastolicBp, setDiastolicBp] = useState<string>('');
  const [pulseRate, setPulseRate] = useState<string>('');
  const [respiratoryRate, setRespiratoryRate] = useState<string>('');
  const [temperatureCelsius, setTemperatureCelsius] = useState<string>('');
  const [fundalHeightCm, setFundalHeightCm] = useState<string>('');
  const [uterineTone, setUterineTone] = useState<UterineTone | ''>('');
  const [lochiaAmount, setLochiaAmount] = useState<LochiaAmount | ''>('');
  const [lochiaType, setLochiaType] = useState<LochiaType | ''>('');
  const [perinealWoundStatus, setPerinealWoundStatus] = useState<string>('');
  const [painScore, setPainScore] = useState<string>('');
  const [bladderStatus, setBladderStatus] = useState<BladderStatus | ''>('');
  const [clinicalReviewStatus, setClinicalReviewStatus] = useState<MaternalReviewStatus | ''>('');
  const [clinicalNotes, setClinicalNotes] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uterineTone) {
      setErrorMsg('Select the uterine tone.');
      return;
    }
    if (!clinicalReviewStatus) {
      setErrorMsg('Select the review status.');
      return;
    }
    try {
      setSubmitting(true);
      setErrorMsg(null);

      const sys = systolicBp ? parseInt(systolicBp, 10) : undefined;
      const dia = diastolicBp ? parseInt(diastolicBp, 10) : undefined;
      const pulse = pulseRate ? parseInt(pulseRate, 10) : undefined;
      const rr = respiratoryRate ? parseInt(respiratoryRate, 10) : undefined;
      const temp = temperatureCelsius ? parseFloat(temperatureCelsius) : undefined;
      const fundal = fundalHeightCm ? parseInt(fundalHeightCm, 10) : undefined;
      const pain = painScore ? parseInt(painScore, 10) : undefined;

      await onSubmit({
        systolicBp: sys,
        diastolicBp: dia,
        pulseRate: pulse,
        respiratoryRate: rr,
        temperatureCelsius: temp,
        fundalHeightCm: fundal,
        uterineTone,
        lochiaAmount: lochiaAmount || null,
        lochiaType: lochiaType || null,
        perinealWoundStatus: perinealWoundStatus || null,
        painScore: pain,
        bladderStatus: bladderStatus || null,
        clinicalReviewStatus,
        clinicalNotes: clinicalNotes || null,
      });

      onOpenChange(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save maternal assessment.';
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <Activity className="w-4 h-4 text-teal-600" />
            Record Postpartum Maternal Assessment
          </DialogTitle>
          {patientLabel && (
            <p className="font-mono text-xs font-semibold text-slate-700">{patientLabel}</p>
          )}
          <DialogDescription className="text-xs text-muted-foreground">
            Document vitals, uterine tone, lochia, perineum condition, and clinical escalation
            review.
          </DialogDescription>
        </DialogHeader>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-systolic-bp-mmhg" className="text-xs">
                Systolic BP (mmHg)
              </Label>
              <Input
                id="maternal-postpartum-systolic-bp-mmhg"
                type="number"
                inputMode="numeric"
                min="50"
                max="260"
                value={systolicBp}
                onChange={(e) => setSystolicBp(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-diastolic-bp-mmhg" className="text-xs">
                Diastolic BP (mmHg)
              </Label>
              <Input
                id="maternal-postpartum-diastolic-bp-mmhg"
                type="number"
                inputMode="numeric"
                min="30"
                max="180"
                value={diastolicBp}
                onChange={(e) => setDiastolicBp(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-pulse-rate-bpm" className="text-xs">
                Pulse Rate (bpm)
              </Label>
              <Input
                id="maternal-postpartum-pulse-rate-bpm"
                type="number"
                inputMode="numeric"
                min="30"
                max="220"
                value={pulseRate}
                onChange={(e) => setPulseRate(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-temp-c" className="text-xs">
                Temp (°C)
              </Label>
              <Input
                id="maternal-postpartum-temp-c"
                type="number"
                inputMode="decimal"
                step="0.1"
                min="30"
                max="45"
                value={temperatureCelsius}
                onChange={(e) => setTemperatureCelsius(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-respiratory-rate" className="text-xs">
                Resp. Rate (/min)
              </Label>
              <Input
                id="maternal-postpartum-respiratory-rate"
                type="number"
                inputMode="numeric"
                min="8"
                max="60"
                value={respiratoryRate}
                onChange={(e) => setRespiratoryRate(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-fundal-height-cm" className="text-xs">
                Fundal Height (cm)
              </Label>
              <Input
                id="maternal-postpartum-fundal-height-cm"
                type="number"
                inputMode="numeric"
                min="0"
                max="40"
                value={fundalHeightCm}
                onChange={(e) => setFundalHeightCm(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-uterine-tone" className="text-xs">
                Uterine Tone *
              </Label>
              <select
                id="maternal-postpartum-uterine-tone"
                value={uterineTone}
                onChange={(e) => setUterineTone(e.target.value as UterineTone)}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                required
              >
                <option value="" disabled>
                  Select
                </option>
                <option value={UterineTone.WELL_CONTRACTED}>Well Contracted</option>
                <option value={UterineTone.RELAXED_BOGGY}>Relaxed / Boggy</option>
                <option value={UterineTone.TONIC}>Tonic</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-lochia-amount" className="text-xs">
                Lochia Amount
              </Label>
              <select
                id="maternal-postpartum-lochia-amount"
                value={lochiaAmount}
                onChange={(e) => setLochiaAmount(e.target.value as LochiaAmount | '')}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
              >
                <option value="">Not assessed</option>
                <option value={LochiaAmount.NORMAL}>Normal</option>
                <option value={LochiaAmount.SCANT}>Scant</option>
                <option value={LochiaAmount.MODERATE}>Moderate</option>
                <option value={LochiaAmount.HEAVY_EXCESSIVE}>Heavy / Excessive</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-lochia-type" className="text-xs">
                Lochia Type
              </Label>
              <select
                id="maternal-postpartum-lochia-type"
                value={lochiaType}
                onChange={(e) => setLochiaType(e.target.value as LochiaType | '')}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
              >
                <option value="">Not assessed</option>
                <option value={LochiaType.RUBRA}>Rubra (Red)</option>
                <option value={LochiaType.SEROSA}>Serosa (Pink/Brown)</option>
                <option value={LochiaType.ALBA}>Alba (White/Yellow)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-pain-score-0-10" className="text-xs">
                Pain Score (0-10)
              </Label>
              <Input
                id="maternal-postpartum-pain-score-0-10"
                type="number"
                inputMode="numeric"
                min="0"
                max="10"
                value={painScore}
                onChange={(e) => setPainScore(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-bladder-status" className="text-xs">
                Bladder Status
              </Label>
              <select
                id="maternal-postpartum-bladder-status"
                value={bladderStatus}
                onChange={(e) => setBladderStatus(e.target.value as BladderStatus | '')}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
              >
                <option value="">Not assessed</option>
                {Object.values(BladderStatus).map((s) => (
                  <option key={s} value={s}>
                    {BLADDER_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="maternal-postpartum-clinical-review-status" className="text-xs">
                Clinical Review Status *
              </Label>
              <select
                id="maternal-postpartum-clinical-review-status"
                value={clinicalReviewStatus}
                onChange={(e) => setClinicalReviewStatus(e.target.value as MaternalReviewStatus)}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                required
              >
                <option value="" disabled>
                  Select
                </option>
                <option value={MaternalReviewStatus.ROUTINE}>Routine Observation</option>
                <option value={MaternalReviewStatus.REVIEW_REQUESTED}>
                  Review Requested by Doctor
                </option>
                <option value={MaternalReviewStatus.ESCALATED}>Escalated Emergency</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="maternal-postpartum-perineal-wound-status" className="text-xs">
              Perineal Wound Status
            </Label>
            <Input
              id="maternal-postpartum-perineal-wound-status"
              type="text"
              value={perinealWoundStatus}
              onChange={(e) => setPerinealWoundStatus(e.target.value)}
              placeholder="e.g. Clean, dry, sutured episiotomy intact..."
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="maternal-postpartum-clinical-notes" className="text-xs">
              Clinical Notes
            </Label>
            <textarea
              id="maternal-postpartum-clinical-notes"
              rows={2}
              value={clinicalNotes}
              onChange={(e) => setClinicalNotes(e.target.value)}
              placeholder="Postpartum recovery observations..."
              className="w-full p-2 rounded-md border border-input bg-background text-xs"
            />
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={submitting} className="gap-2">
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Assessment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
