import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MaternalReviewStatus, UterineTone } from '@lrms/shared';
import { MaternalPostpartumModal } from '../../src/features/delivery/components/MaternalPostpartumModal.js';

function open() {
  const onSubmit = vi.fn(async () => {});
  const onOpenChange = vi.fn();
  render(
    <MaternalPostpartumModal
      open
      onOpenChange={onOpenChange}
      onSubmit={onSubmit}
      patientLabel="ADM-2026-0042 (bed L-03)"
    />,
  );
  return { onSubmit, onOpenChange };
}

describe('MaternalPostpartumModal', () => {
  it('requires the uterine tone before saving', async () => {
    const user = userEvent.setup();
    const { onSubmit } = open();
    screen.getByLabelText(/Uterine Tone/).removeAttribute('required');
    screen.getByLabelText(/Clinical Review Status/).removeAttribute('required');
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(screen.getByText('Select the uterine tone.')).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('sends every vital sign entered, including respiratory rate and fundal height', async () => {
    const user = userEvent.setup();
    const { onSubmit, onOpenChange } = open();
    await user.type(screen.getByLabelText(/Systolic BP/), '118');
    await user.type(screen.getByLabelText(/Diastolic BP/), '76');
    await user.type(screen.getByLabelText(/Pulse Rate/), '84');
    await user.type(screen.getByLabelText(/Resp\. Rate/), '18');
    await user.type(screen.getByLabelText(/Temp/), '36.8');
    await user.type(screen.getByLabelText(/Fundal Height/), '14');
    await user.selectOptions(screen.getByLabelText(/Uterine Tone/), UterineTone.WELL_CONTRACTED);
    await user.selectOptions(
      screen.getByLabelText(/Clinical Review Status/),
      MaternalReviewStatus.ROUTINE,
    );
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        systolicBp: 118,
        diastolicBp: 76,
        pulseRate: 84,
        respiratoryRate: 18,
        temperatureCelsius: 36.8,
        fundalHeightCm: 14,
        uterineTone: UterineTone.WELL_CONTRACTED,
      }),
    );
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('leaves blank fields out instead of sending zero', async () => {
    const user = userEvent.setup();
    const { onSubmit } = open();
    await user.selectOptions(screen.getByLabelText(/Uterine Tone/), UterineTone.TONIC);
    await user.selectOptions(
      screen.getByLabelText(/Clinical Review Status/),
      MaternalReviewStatus.ROUTINE,
    );
    await user.click(screen.getByRole('button', { name: /save/i }));
    const sent = (onSubmit.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent.systolicBp).toBeUndefined();
    expect(sent.respiratoryRate).toBeUndefined();
    expect(sent.fundalHeightCm).toBeUndefined();
  });

  it('keeps the dialog open and shows the error when saving fails', async () => {
    const user = userEvent.setup();
    const { onSubmit, onOpenChange } = open();
    onSubmit.mockRejectedValueOnce(new Error('Admission is closed'));
    await user.selectOptions(screen.getByLabelText(/Uterine Tone/), UterineTone.TONIC);
    await user.selectOptions(
      screen.getByLabelText(/Clinical Review Status/),
      MaternalReviewStatus.ROUTINE,
    );
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(await screen.findByText('Admission is closed')).toBeVisible();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});
