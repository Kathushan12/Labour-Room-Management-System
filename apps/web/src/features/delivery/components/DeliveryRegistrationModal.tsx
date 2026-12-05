import React, { useState, useEffect } from 'react';
import { CreateDeliveryInput, DeliveryDto, DeliveryMode, UpdateDeliveryInput } from '@lrms/shared';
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
import { FieldError, errorProps } from '../../../components/ui/field-error.js';
import { AlertCircle, Loader2 } from 'lucide-react';
import { StaffSelect, StaffOption } from './StaffSelect.js';
import { colomboInputToIso, toColomboInput } from '../../../lib/datetime.js';

interface DeliveryRegistrationModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingDelivery?: DeliveryDto | null;
  onSubmit: (input: CreateDeliveryInput | UpdateDeliveryInput) => Promise<void>;
  doctors: StaffOption[];
  nurses: StaffOption[];
  defaultDoctorId: string;
  defaultMidwifeId: string;
  patientLabel?: string;
}

export const DeliveryRegistrationModal: React.FC<DeliveryRegistrationModalProps> = ({
  open,
  onOpenChange,
  existingDelivery,
  onSubmit,
  doctors,
  nurses,
  defaultDoctorId,
  defaultMidwifeId,
  patientLabel,
}) => {
  const isEditing = Boolean(existingDelivery);

  const [deliveryTimestamp, setDeliveryTimestamp] = useState('');
  const [deliveryMode, setDeliveryMode] = useState<DeliveryMode | ''>('');
  const [deliveryLocation, setDeliveryLocation] = useState('Ward 18 - Labour Room');
  const [attendingDoctorId, setAttendingDoctorId] = useState('');
  const [responsibleMidwifeId, setResponsibleMidwifeId] = useState('');
  const [estimatedBloodLossMl, setEstimatedBloodLossMl] = useState<string>('');
  const [perinealTraumaStatus, setPerinealTraumaStatus] = useState('');
  const [placentaStatus, setPlacentaStatus] = useState('');
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [amendmentReason, setAmendmentReason] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [doctorError, setDoctorError] = useState<string | null>(null);
  const [lossError, setLossError] = useState<string | null>(null);
  const [modeError, setModeError] = useState<string | null>(null);

  useEffect(() => {
    if (existingDelivery) {
      setDeliveryTimestamp(
        existingDelivery.deliveryTimestamp
          ? toColomboInput(existingDelivery.deliveryTimestamp)
          : '',
      );
      setDeliveryMode(existingDelivery.deliveryMode);
      setDeliveryLocation(existingDelivery.deliveryLocation);
      setAttendingDoctorId(existingDelivery.attendingDoctorId);
      setResponsibleMidwifeId(existingDelivery.responsibleMidwifeId || '');
      setEstimatedBloodLossMl(
        existingDelivery.estimatedBloodLossMl !== null
          ? String(existingDelivery.estimatedBloodLossMl)
          : '',
      );
      setPerinealTraumaStatus(existingDelivery.perinealTraumaStatus || '');
      setPlacentaStatus(existingDelivery.placentaStatus || '');
      setClinicalNotes(existingDelivery.clinicalNotes || '');
      setAmendmentReason('');
    } else {
      setDeliveryTimestamp(toColomboInput());
      setDeliveryMode('');
      setDeliveryLocation('Ward 18 - Labour Room');
      setAttendingDoctorId(defaultDoctorId);
      setResponsibleMidwifeId(defaultMidwifeId);
      setEstimatedBloodLossMl('');
      setPerinealTraumaStatus('');
      setPlacentaStatus('');
      setClinicalNotes('');
      setAmendmentReason('');
    }
    setErrorMsg(null);
    setTimeError(null);
    setDoctorError(null);
    setLossError(null);
    setModeError(null);
  }, [existingDelivery, open, defaultDoctorId, defaultMidwifeId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErrorMsg(null);

    const bloodLoss = estimatedBloodLossMl ? parseInt(estimatedBloodLossMl, 10) : undefined;
    const timeProblem = !deliveryTimestamp
      ? 'Enter the delivery date and time.'
      : new Date(colomboInputToIso(deliveryTimestamp)) > new Date()
        ? 'The delivery time cannot be in the future.'
        : null;
    const doctorProblem = attendingDoctorId ? null : 'Select the attending doctor.';
    const modeProblem = deliveryMode ? null : 'Select the delivery mode.';
    const lossProblem =
      bloodLoss !== undefined && (isNaN(bloodLoss) || bloodLoss < 0 || bloodLoss > 10000)
        ? 'Enter blood loss as a whole number from 0 to 10,000 mL.'
        : null;
    setTimeError(timeProblem);
    setDoctorError(doctorProblem);
    setLossError(lossProblem);
    setModeError(modeProblem);
    if (timeProblem || doctorProblem || lossProblem || !deliveryMode) return;

    try {
      setSubmitting(true);
      if (isEditing) {
        await onSubmit({
          deliveryTimestamp: colomboInputToIso(deliveryTimestamp),
          deliveryMode,
          deliveryLocation,
          attendingDoctorId,
          responsibleMidwifeId: responsibleMidwifeId || null,
          estimatedBloodLossMl: bloodLoss,
          perinealTraumaStatus: perinealTraumaStatus || null,
          placentaStatus: placentaStatus || null,
          clinicalNotes: clinicalNotes || null,
          amendmentReason: amendmentReason || undefined,
        });
      } else {
        await onSubmit({
          deliveryTimestamp: colomboInputToIso(deliveryTimestamp),
          deliveryMode,
          deliveryLocation,
          attendingDoctorId,
          responsibleMidwifeId: responsibleMidwifeId || null,
          estimatedBloodLossMl: bloodLoss,
          perinealTraumaStatus: perinealTraumaStatus || null,
          placentaStatus: placentaStatus || null,
          clinicalNotes: clinicalNotes || null,
        });
      }
      onOpenChange(false);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save delivery event record.';
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-slate-900 dark:text-slate-100">
            {isEditing ? 'Amend Delivery Record' : 'Record Delivery Event'}
          </DialogTitle>
          {patientLabel && (
            <p className="font-mono text-xs font-semibold text-slate-700">{patientLabel}</p>
          )}
          <DialogDescription className="text-xs text-muted-foreground">
            Labour Room Ward 18 delivery event details, obstetric team attribution, and blood loss.
          </DialogDescription>
        </DialogHeader>

        {errorMsg && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-xs text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form noValidate onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Delivery Timestamp *</Label>
              <Input
                id="delivery-time"
                type="datetime-local"
                value={deliveryTimestamp}
                onChange={(e) => setDeliveryTimestamp(e.target.value)}
                className="text-xs"
                {...errorProps('delivery-time', timeError)}
              />
              <FieldError id="delivery-time-error" message={timeError} />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Delivery Mode *</Label>
              <select
                id="delivery-mode"
                value={deliveryMode}
                onChange={(e) => setDeliveryMode(e.target.value as DeliveryMode | '')}
                className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs"
                {...errorProps('delivery-mode', modeError)}
              >
                <option value="" disabled>
                  Select delivery mode
                </option>
                <option value={DeliveryMode.NORMAL}>Normal</option>
                <option value={DeliveryMode.ASSISTED}>Assisted</option>
                <option value={DeliveryMode.CESAREAN}>Cesarean</option>
              </select>
              <FieldError id="delivery-mode-error" message={modeError} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Attending Doctor *</Label>
              <StaffSelect
                value={attendingDoctorId}
                onChange={setAttendingDoctorId}
                options={doctors}
                placeholder="Select doctor"
              />
              <FieldError id="delivery-doctor-error" message={doctorError} />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Responsible Nurse / Midwife (Optional)</Label>
              <StaffSelect
                value={responsibleMidwifeId}
                onChange={setResponsibleMidwifeId}
                options={nurses}
                placeholder="None selected"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs">Blood Loss (mL)</Label>
              <Input
                id="delivery-blood-loss"
                type="number"
                inputMode="numeric"
                min="0"
                max="10000"
                value={estimatedBloodLossMl}
                onChange={(e) => setEstimatedBloodLossMl(e.target.value)}
                placeholder="mL"
                className="text-xs"
                {...errorProps('delivery-blood-loss', lossError)}
              />
              <FieldError id="delivery-blood-loss-error" message={lossError} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="delivery-registration-perineal-trauma" className="text-xs">
                Perineal Trauma
              </Label>
              <Input
                id="delivery-registration-perineal-trauma"
                type="text"
                value={perinealTraumaStatus}
                onChange={(e) => setPerinealTraumaStatus(e.target.value)}
                placeholder="Intact / Episiotomy / 1st-4th degree"
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="delivery-registration-placenta-status" className="text-xs">
                Placenta Status
              </Label>
              <Input
                id="delivery-registration-placenta-status"
                type="text"
                value={placentaStatus}
                onChange={(e) => setPlacentaStatus(e.target.value)}
                placeholder="Complete / Manual removal"
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="delivery-registration-delivery-location" className="text-xs">
              Delivery Location
            </Label>
            <Input
              id="delivery-registration-delivery-location"
              type="text"
              value={deliveryLocation}
              onChange={(e) => setDeliveryLocation(e.target.value)}
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="delivery-registration-clinical-notes" className="text-xs">
              Clinical Notes
            </Label>
            <textarea
              id="delivery-registration-clinical-notes"
              rows={2}
              value={clinicalNotes}
              onChange={(e) => setClinicalNotes(e.target.value)}
              placeholder="Notable clinical observations during second and third stage of labour..."
              className="w-full p-2 rounded-md border border-input bg-background text-xs"
            />
          </div>

          {isEditing && (
            <div className="space-y-1.5 p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900">
              <Label
                htmlFor="delivery-registration-amendment-justification-requir"
                className="text-xs text-amber-900 dark:text-amber-300 font-semibold"
              >
                Amendment Justification (Required if record was finalized)
              </Label>
              <Input
                id="delivery-registration-amendment-justification-requir"
                type="text"
                value={amendmentReason}
                onChange={(e) => setAmendmentReason(e.target.value)}
                placeholder="Reason for modifying delivery clinical details..."
                className="h-8 text-xs bg-white dark:bg-slate-900"
              />
            </div>
          )}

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
              {isEditing ? 'Save Changes' : 'Record Delivery'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
