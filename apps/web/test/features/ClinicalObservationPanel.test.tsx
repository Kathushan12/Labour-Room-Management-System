import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  ROLE_PERMISSIONS,
  UserRole,
  type AdmissionObservationsSummaryDto,
  type MaternalObservationDto,
} from '@lrms/shared';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const api = vi.hoisted(() => ({
  getObservationsSummary: vi.fn(),
  getPartograph: vi.fn(),
}));

vi.mock('../../src/hooks/useAuth.js', () => ({ useAuth: () => auth.value }));
vi.mock('../../src/services/observations.api.js', () => ({ observationsApi: api }));
vi.mock('../../src/components/ui/toast.js', () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

import { ClinicalObservationPanel } from '../../src/features/observations/components/ClinicalObservationPanel.js';

const vitals: MaternalObservationDto = {
  id: 'obs-1',
  admissionId: 'adm-1',
  recordedByUserId: 'nurse-1',
  systolicBp: 118,
  diastolicBp: 76,
  bloodGlucoseValue: null,
  bloodGlucoseUnit: null,
  temperatureCelsius: null,
  pulseRateBpm: 82,
  respiratoryRate: null,
  oxygenSaturationPercent: null,
  clinicalNotes: null,
  observationTimestamp: '2026-12-06T04:00:00.000Z',
  supersedesId: null,
  supersedeReason: null,
  createdAt: '2026-12-06T04:00:00.000Z',
  highlights: [],
};

const summary: AdmissionObservationsSummaryDto = {
  admissionId: 'adm-1',
  maternalCount: 1,
  fetalCount: 0,
  labourAssessmentCount: 0,
  contractionCount: 0,
  totalObservationsCount: 1,
  latestObservationTimestamp: vitals.observationTimestamp,
  lastFetalHeartRateAt: null,
  fhrObservationDue: false,
  fhrObservationDueAfterMinutes: null,
  lastMaternalVitalsAt: vitals.observationTimestamp,
  maternalVitalsDue: false,
  maternalVitalsDueAfterMinutes: null,
  vitalSignReminders: [],
  secondStageOfLabour: false,
  wardObservationSettingsNote: null,
  maternalObservations: [vitals],
  fetalObservations: [],
  labourAssessments: [],
  contractions: [],
  amendments: [],
};

async function openMaternalTab(role: UserRole, isActive: boolean) {
  auth.value = { role, permissions: ROLE_PERMISSIONS[role] };
  render(<ClinicalObservationPanel admissionId="adm-1" isActive={isActive} />);
  await userEvent.click(await screen.findByRole('tab', { name: 'Maternal Vitals' }));
  await screen.findByText('BP: 118/76 mmHg');
}

beforeEach(() => {
  api.getObservationsSummary.mockResolvedValue(summary);
  api.getPartograph.mockResolvedValue(null);
});

describe('ClinicalObservationPanel (REQ-8.4 closed admissions)', () => {
  it('lets the nurse record, escalate and amend while the admission is open', async () => {
    await openMaternalTab(UserRole.NURSE_STAFF, true);
    expect(screen.getByRole('button', { name: /Record Maternal Vitals/ })).toBeInTheDocument();
    expect(screen.getByTestId('btn-escalate-maternal-obs')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Amend/ })).toBeInTheDocument();
  });

  it('offers the nurse no new entries, escalation or amendment after discharge', async () => {
    await openMaternalTab(UserRole.NURSE_STAFF, false);
    expect(
      screen.queryByRole('button', { name: /Record Maternal Vitals/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('btn-escalate-maternal-obs')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Amend/ })).not.toBeInTheDocument();
  });

  it('still lets a doctor correct an entry after discharge, but not add one', async () => {
    await openMaternalTab(UserRole.DOCTOR, false);
    expect(
      screen.queryByRole('button', { name: /Record Maternal Vitals/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('btn-escalate-maternal-obs')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Amend/ })).toBeInTheDocument();
  });

  it('does not offer escalation to a role without the escalation permission', async () => {
    await openMaternalTab(UserRole.ADMIN, true);
    expect(screen.queryByTestId('btn-escalate-maternal-obs')).not.toBeInTheDocument();
  });
});

describe('ClinicalObservationPanel observation reminders', () => {
  it('shows each due vital sign, the second-stage FHR reminder and the ward settings source', async () => {
    api.getObservationsSummary.mockResolvedValue({
      ...summary,
      fhrObservationDue: true,
      fhrObservationDueAfterMinutes: 5,
      secondStageOfLabour: true,
      vitalSignReminders: [
        { vitalSign: 'PULSE', dueAfterMinutes: 60, lastRecordedAt: null, due: true },
        { vitalSign: 'TEMPERATURE', dueAfterMinutes: 240, lastRecordedAt: null, due: false },
      ],
      wardObservationSettingsNote: 'provisional, confirm with ward staff',
    });
    await openMaternalTab(UserRole.NURSE_STAFF, true);

    expect(
      screen.getByText(/no fetal heart rate \(second stage\) recorded in the last 5 minutes/),
    ).toBeVisible();
    expect(screen.getByText(/no pulse recorded in the last 60 minutes/)).toBeVisible();
    expect(screen.queryByText(/no temperature recorded/)).not.toBeInTheDocument();
    expect(
      screen.getByText('Ward observation settings: provisional, confirm with ward staff'),
    ).toBeVisible();
  });
});
