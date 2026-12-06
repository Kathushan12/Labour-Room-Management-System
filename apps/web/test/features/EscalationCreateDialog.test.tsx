import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ClinicalObservationType, EscalationReason } from '@lrms/shared';

const mocks = vi.hoisted(() => ({
  createEscalation: vi.fn(),
}));

vi.mock('../../src/services/clinical-care.api.js', () => ({
  clinicalCareApi: { createEscalation: mocks.createEscalation },
}));
vi.mock('../../src/services/admissions.api.js', () => ({
  fetchAdmissionDetail: async () => ({ data: { admissionReferenceId: 'ADM-2026-0042' } }),
}));
vi.mock('../../src/services/beds.api.js', () => ({
  fetchAdmissionBedHistory: async () => ({
    data: { items: [{ bedNumber: 'L-03', releasedAt: null }] },
  }),
}));

import { EscalationCreateDialog } from '../../src/features/clinical-care/components/EscalationCreateDialog.js';

const onCreated = vi.fn();
const onClose = vi.fn();

function open(type: ClinicalObservationType | null = ClinicalObservationType.FETAL) {
  render(
    <EscalationCreateDialog
      admissionId="adm-1"
      sourceObservationType={type}
      sourceObservationId="obs-1"
      isOpen
      onClose={onClose}
      onCreated={onCreated}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createEscalation.mockResolvedValue({});
});

describe('EscalationCreateDialog (REQ-6.2, SAF-4)', () => {
  it('asks for one confirmation that names the patient and bed before sending', async () => {
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Escalate' }));
    expect(mocks.createEscalation).not.toHaveBeenCalled();
    expect(
      await screen.findByText(/Confirm escalation of ADM-2026-0042 \(bed L-03\)/),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Confirm Escalation' }));
    await waitFor(() => expect(mocks.createEscalation).toHaveBeenCalledTimes(1));
    expect(mocks.createEscalation).toHaveBeenCalledWith(
      'adm-1',
      expect.objectContaining({
        reason: EscalationReason.FETAL_DISTRESS,
        sourceObservationId: 'obs-1',
      }),
    );
    expect(onCreated).toHaveBeenCalled();
  });

  it('starts from maternal complication for a maternal observation', () => {
    open(ClinicalObservationType.MATERNAL);
    expect(screen.getByLabelText(/reason/i, { selector: 'select' })).toHaveValue(
      EscalationReason.MATERNAL_COMPLICATION,
    );
  });

  it('needs a description when the reason is Other', async () => {
    const user = userEvent.setup();
    open();
    await user.selectOptions(
      screen.getByLabelText(/reason/i, { selector: 'select' }),
      EscalationReason.OTHER,
    );
    await user.click(screen.getByRole('button', { name: 'Escalate' }));
    expect(screen.getByText('Describe the reason when you choose Other.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Confirm Escalation' })).not.toBeInTheDocument();
  });

  it('shows the existing alert when the patient is already escalated', async () => {
    mocks.createEscalation.mockRejectedValue(
      Object.assign(new Error('Already escalated'), {
        response: {
          data: {
            error: { code: 'ALREADY_ESCALATED', message: 'Already escalated', details: null },
          },
          status: 409,
        },
      }),
    );
    const user = userEvent.setup();
    open();
    await user.click(screen.getByRole('button', { name: 'Escalate' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Escalation' }));
    expect(await screen.findByText('Already escalated')).toBeVisible();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Escalate' })).toBeVisible();
  });
});
