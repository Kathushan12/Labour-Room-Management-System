import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  EscalationCategory,
  EscalationPriority,
  SocketEvent,
  UserRole,
  type AlertNewPayload,
} from '@lrms/shared';

const mocks = vi.hoisted(() => ({
  role: 'DOCTOR' as string,
  handlers: new Map<string, (payload: unknown) => void>(),
  emitWithAck: vi.fn(),
  acknowledgeEscalation: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth.js', () => ({ useAuth: () => ({ role: mocks.role }) }));
vi.mock('../../src/hooks/useRealtimeNotifications.js', () => ({
  useSocketEvent: (event: string, handler: (payload: unknown) => void) => {
    mocks.handlers.set(event, handler);
  },
}));
vi.mock('../../src/services/realtime.js', () => ({
  realtimeClient: { emitWithAck: mocks.emitWithAck },
}));
vi.mock('../../src/services/clinical-care.api.js', () => ({
  clinicalCareApi: { acknowledgeEscalation: mocks.acknowledgeEscalation },
}));
vi.mock('../../src/lib/alert-sound.js', () => ({
  playAlertTone: vi.fn(),
  unlockAlertAudio: vi.fn(),
  vibrateAlert: vi.fn(),
}));

import { DoctorAlertOverlay } from '../../src/features/alerts/DoctorAlertOverlay.js';

const alert: AlertNewPayload = {
  escalationId: 'esc-1',
  admissionId: 'adm-1',
  escalationReferenceId: 'ESC-2612-0001',
  admissionReferenceId: 'LR-2612-0007',
  bedNumber: 'BED-03',
  riskFlags: ['HYPERTENSION', 'PRIOR_CESAREAN'],
  category: EscalationCategory.FETAL,
  priority: EscalationPriority.URGENT,
  clinicalReason: 'Late decelerations on CTG',
  dispatchedAt: '2026-12-06T04:00:00.000Z',
};

function receive(payload: AlertNewPayload) {
  act(() => mocks.handlers.get(SocketEvent.ALERT_NEW)!(payload));
}

beforeEach(() => {
  mocks.role = UserRole.DOCTOR;
  mocks.handlers.clear();
  mocks.emitWithAck.mockReset().mockResolvedValue({ ok: true });
  mocks.acknowledgeEscalation.mockReset().mockResolvedValue({ success: true });
});

describe('DoctorAlertOverlay (REQ-7.3, 7.4, 7.5)', () => {
  it('sends a receipt and shows Ref ID, bed, risk flags and reason full screen', () => {
    render(<DoctorAlertOverlay />);
    receive(alert);

    expect(mocks.emitWithAck).toHaveBeenCalledWith(SocketEvent.ALERT_RECEIPT, {
      escalationId: 'esc-1',
    });
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('LR-2612-0007');
    expect(dialog).toHaveTextContent('BED-03');
    expect(dialog).toHaveTextContent('HYPERTENSION');
    expect(dialog).toHaveTextContent('PRIOR_CESAREAN');
    expect(dialog).toHaveTextContent('Late decelerations on CTG');
    expect(screen.getByRole('button', { name: 'Acknowledge' })).toHaveFocus();
  });

  it('acknowledges with one tap and closes', async () => {
    render(<DoctorAlertOverlay />);
    receive(alert);
    await userEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));

    expect(mocks.acknowledgeEscalation).toHaveBeenCalledWith('adm-1', 'esc-1', expect.any(Object));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('keeps the alert open and says why when acknowledgement fails', async () => {
    mocks.acknowledgeEscalation.mockRejectedValue({
      response: { data: { error: { message: 'Only the attending doctor can acknowledge' } } },
    });
    render(<DoctorAlertOverlay />);
    receive(alert);
    await userEvent.click(screen.getByRole('button', { name: 'Acknowledge' }));

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Only the attending doctor can acknowledge',
    );
  });

  it('never shows the doctor alert on a nurse device', () => {
    mocks.role = UserRole.NURSE_STAFF;
    render(<DoctorAlertOverlay />);
    receive(alert);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(mocks.emitWithAck).not.toHaveBeenCalled();
  });
});
