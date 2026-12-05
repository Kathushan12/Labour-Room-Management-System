import React, { useState } from 'react';
import {
  CreatePostpartumNewbornAssessmentInput,
  NewbornCordCondition,
  NewbornFeedingStatus,
  NewbornGeneralCondition,
  NewbornJaundiceStatus,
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
import { Activity, AlertCircle, Baby, Loader2 } from 'lucide-react';

interface NewbornCareModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  newbornId: string;
  babyLabel: string;
  onSubmit: (input: CreatePostpartumNewbornAssessmentInput) => Promise<void>;
}

export const NewbornCareModal: React.FC<NewbornCareModalProps> = ({
  open,
  onOpenChange,
  newbornId,
  babyLabel,
  onSubmit,
}) => {
  const [generalCondition, setGeneralCondition] = useState<NewbornGeneralCondition | ''>('');
  const [respiratoryRate, setRespiratoryRate] = useState<string>('');
  const [heartRate, setHeartRate] = useState<string>('');
  const [temperatureCelsius, setTemperatureCelsius] = useState<string>('');
  const [feedingStatus, setFeedingStatus] = useState<NewbornFeedingStatus | ''>('');
  const [cordCondition, setCordCondition] = useState<NewbornCordCondition | ''>('');
  const [urinePassed, setUrinePassed] = useState<boolean>(false);
  const [meconiumPassed, setMeconiumPassed] = useState<boolean>(false);
  const [jaundiceStatus, setJaundiceStatus] = useState<NewbornJaundiceStatus | ''>('');
  const [clinicalNotes, setClinicalNotes] = useState<string>('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!generalCondition || !feedingStatus || !cordCondition || !jaundiceStatus) {
      setErrorMsg(
        'Select the general condition, feeding status, cord condition and jaundice status.',
      );
      return;
    }
    try {
      setSubmitting(true);
      setErrorMsg(null);

      const rr = respiratoryRate ? parseInt(respiratoryRate, 10) : undefined;
      const hr = heartRate ? parseInt(heartRate, 10) : undefined;
      const temp = temperatureCelsius ? parseFloat(temperatureCelsius) : undefined;

      await onSubmit({
        generalCondition,
        respiratoryRate: rr,
        heartRate: hr,
        temperatureCelsius: temp,
        feedingStatus,
        cordCondition,
        urinePassed,
        meconiumPassed,
        jaundiceStatus,
        clinicalNotes: clinicalNotes || null,
      });

      onOpenChange(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save newborn assessment.';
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
            <Baby className="w-4 h-4 text-teal-600" />
            Record Postpartum Newborn Assessment — {babyLabel}
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Vital signs, feeding tolerance, umbilical cord check, urine/meconium excretion, and
            neonatal jaundice.
          </DialogDescription>
        </DialogHeader>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="newborn-care-general-clinical-condition" className="text-xs">
                General Clinical Condition *
              </Label>
              <select
                id="newborn-care-general-clinical-condition"
                value={generalCondition}
                onChange={(e) => setGeneralCondition(e.target.value as NewbornGeneralCondition)}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                required
              >
                <option value="" disabled>
                  Select
                </option>
                <option value={NewbornGeneralCondition.VIGOROUS_ALERT}>Vigorous & Alert</option>
                <option value={NewbornGeneralCondition.LETHARGIC}>Lethargic</option>
                <option value={NewbornGeneralCondition.IRRITABLE}>Irritable</option>
                <option value={NewbornGeneralCondition.CYANOTIC}>Cyanotic</option>
                <option value={NewbornGeneralCondition.APNEIC}>Apneic</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="newborn-care-feeding-status" className="text-xs">
                Feeding Status *
              </Label>
              <select
                id="newborn-care-feeding-status"
                value={feedingStatus}
                onChange={(e) => setFeedingStatus(e.target.value as NewbornFeedingStatus)}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                required
              >
                <option value="" disabled>
                  Select
                </option>
                <option value={NewbornFeedingStatus.BREASTFEEDING_DIRECT}>
                  Direct Breastfeeding (Good latch)
                </option>
                <option value={NewbornFeedingStatus.EXPRESSED_BREAST_MILK}>
                  Expressed Breast Milk (EBM)
                </option>
                <option value={NewbornFeedingStatus.FORMULA}>Formula</option>
                <option value={NewbornFeedingStatus.IV_FLUIDS}>IV Fluids</option>
                <option value={NewbornFeedingStatus.NOT_TOLERATING}>
                  Not Tolerating / Vomiting
                </option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="newborn-care-heart-rate-bpm" className="text-xs">
                Heart Rate (bpm)
              </Label>
              <Input
                id="newborn-care-heart-rate-bpm"
                type="number"
                inputMode="numeric"
                min="50"
                max="240"
                value={heartRate}
                onChange={(e) => setHeartRate(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="newborn-care-resp-rate-breaths-m" className="text-xs">
                Resp Rate (breaths/m)
              </Label>
              <Input
                id="newborn-care-resp-rate-breaths-m"
                type="number"
                inputMode="numeric"
                min="10"
                max="120"
                value={respiratoryRate}
                onChange={(e) => setRespiratoryRate(e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="newborn-care-axillary-temp-c" className="text-xs">
                Axillary Temp (°C)
              </Label>
              <Input
                id="newborn-care-axillary-temp-c"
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="newborn-care-umbilical-cord-condition" className="text-xs">
                Umbilical Cord Condition *
              </Label>
              <select
                id="newborn-care-umbilical-cord-condition"
                value={cordCondition}
                onChange={(e) => setCordCondition(e.target.value as NewbornCordCondition)}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                required
              >
                <option value="" disabled>
                  Select
                </option>
                <option value={NewbornCordCondition.CLEAN_DRY}>Clean and Dry (Normal)</option>
                <option value={NewbornCordCondition.BLEEDING}>Bleeding Cord</option>
                <option value={NewbornCordCondition.SEROUS_DISCHARGE}>
                  Serous Discharge / Moist
                </option>
                <option value={NewbornCordCondition.ODOROUS}>
                  Odorous / Foul (Infection risk)
                </option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="newborn-care-neonatal-jaundice-status" className="text-xs">
                Neonatal Jaundice Status *
              </Label>
              <select
                id="newborn-care-neonatal-jaundice-status"
                value={jaundiceStatus}
                onChange={(e) => setJaundiceStatus(e.target.value as NewbornJaundiceStatus)}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                required
              >
                <option value="" disabled>
                  Select
                </option>
                <option value={NewbornJaundiceStatus.NONE}>None (No icterus detected)</option>
                <option value={NewbornJaundiceStatus.MILD_FACIAL}>Mild (Facial icterus)</option>
                <option value={NewbornJaundiceStatus.MODERATE_TRUNK}>
                  Moderate (Trunk & Abdomen)
                </option>
                <option value={NewbornJaundiceStatus.SEVERE_DISTAL}>
                  Severe (Distal extremities)
                </option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-slate-50 dark:bg-slate-800/40 rounded-lg border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="urine-passed-checkbox"
                checked={urinePassed}
                onChange={(e) => setUrinePassed(e.target.checked)}
                className="rounded text-primary focus:ring-primary h-3.5 w-3.5"
              />
              <label
                htmlFor="urine-passed-checkbox"
                className="text-xs font-semibold cursor-pointer"
              >
                Urine Passed (Diaper wet)
              </label>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="meconium-passed-checkbox"
                checked={meconiumPassed}
                onChange={(e) => setMeconiumPassed(e.target.checked)}
                className="rounded text-primary focus:ring-primary h-3.5 w-3.5"
              />
              <label
                htmlFor="meconium-passed-checkbox"
                className="text-xs font-semibold cursor-pointer"
              >
                Meconium Passed (Dark stool)
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="newborn-care-clinical-examination-notes" className="text-xs">
              Clinical Examination Notes
            </Label>
            <textarea
              id="newborn-care-clinical-examination-notes"
              rows={2}
              value={clinicalNotes}
              onChange={(e) => setClinicalNotes(e.target.value)}
              placeholder="Neonatal behavior, cry quality, Moro reflex..."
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
              Save Newborn Check
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
