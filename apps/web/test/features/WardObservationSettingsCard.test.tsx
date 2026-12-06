import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WardDto } from '@lrms/shared';

const updateWard = vi.hoisted(() => vi.fn());
vi.mock('../../src/services/wards.api.js', () => ({ updateWard }));

import { WardObservationSettingsCard } from '../../src/features/dashboard/components/WardObservationSettingsCard.js';

const blank = {
  fetalHeartRateMinutes: null,
  fetalHeartRateSecondStageMinutes: null,
  maternalVitalsMinutes: null,
  pulseMinutes: null,
  bloodPressureMinutes: null,
  temperatureMinutes: null,
};

const ward: WardDto = {
  id: 'ward-18',
  name: 'Ward 18',
  code: 'W18',
  totalPhysicalBeds: 7,
  isActive: true,
  alertTimeoutSeconds: 180,
  glucoseHighlightLowMmolL: null,
  glucoseHighlightHighMmolL: null,
  observationIntervals: {},
  observationSettingsNote: null,
  registeredBedsCount: 7,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

beforeEach(() => {
  updateWard.mockReset();
  updateWard.mockImplementation(async (_id: string, input: Partial<WardDto>) => ({
    success: true,
    data: { ...ward, ...input },
  }));
});

describe('WardObservationSettingsCard (SRS Appendix C items 2 and 3)', () => {
  it('starts empty, asks the ward to confirm the numbers and has nothing to save', () => {
    render(<WardObservationSettingsCard ward={ward} />);
    expect(screen.getByText(/Confirm with ward staff/)).toBeVisible();
    expect(screen.getByLabelText('Lower limit')).toHaveValue(null);
    expect(screen.getByLabelText('Upper limit')).toHaveValue(null);
    for (const input of screen.getAllByLabelText(
      /Fetal heart rate|maternal vital sign|Pulse|Blood pressure|Temperature/,
    )) {
      expect(input).toHaveValue(null);
    }
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves the range the ward entered', async () => {
    const user = userEvent.setup();
    render(<WardObservationSettingsCard ward={ward} />);
    await user.type(screen.getByLabelText('Lower limit'), '4');
    await user.type(screen.getByLabelText('Upper limit'), '9.5');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateWard).toHaveBeenCalledWith('ward-18', {
      glucoseHighlightLowMmolL: 4,
      glucoseHighlightHighMmolL: 9.5,
      observationIntervals: {},
      observationSettingsNote: null,
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
  });

  it('switches the highlight off when both limits are cleared', async () => {
    const user = userEvent.setup();
    render(
      <WardObservationSettingsCard
        ward={{ ...ward, glucoseHighlightLowMmolL: 4, glucoseHighlightHighMmolL: 9 }}
      />,
    );
    await user.clear(screen.getByLabelText('Lower limit'));
    await user.clear(screen.getByLabelText('Upper limit'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateWard).toHaveBeenCalledWith('ward-18', {
      glucoseHighlightLowMmolL: null,
      glucoseHighlightHighMmolL: null,
      observationIntervals: {},
      observationSettingsNote: null,
    });
  });

  it('will not save a lower limit that is not below the upper one', async () => {
    const user = userEvent.setup();
    render(<WardObservationSettingsCard ward={ward} />);
    await user.type(screen.getByLabelText('Lower limit'), '9');
    await user.type(screen.getByLabelText('Upper limit'), '4');

    expect(screen.getByText('The lower limit must be below the upper limit.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(updateWard).not.toHaveBeenCalled();
  });

  it('saves intervals only for the care plans the ward filled in', async () => {
    const user = userEvent.setup();
    render(<WardObservationSettingsCard ward={ward} />);
    await user.type(
      document.getElementById('interval-NORMAL_DELIVERY-maternalVitalsMinutes')!,
      '60',
    );
    await user.type(
      document.getElementById('interval-EMERGENCY_CESAREAN-fetalHeartRateMinutes')!,
      '15',
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateWard).toHaveBeenCalledWith('ward-18', {
      glucoseHighlightLowMmolL: null,
      glucoseHighlightHighMmolL: null,
      observationIntervals: {
        NORMAL_DELIVERY: { ...blank, maternalVitalsMinutes: 60 },
        EMERGENCY_CESAREAN: { ...blank, fetalHeartRateMinutes: 15 },
      },
      observationSettingsNote: null,
    });
  });

  it('will not save part minutes or an interval out of bounds', async () => {
    const user = userEvent.setup();
    render(<WardObservationSettingsCard ward={ward} />);
    await user.type(
      document.getElementById('interval-NORMAL_DELIVERY-fetalHeartRateMinutes')!,
      '2',
    );
    expect(screen.getByText(/Enter whole minutes from 5 to 1440/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('saves separate intervals per vital sign and per labour stage, with their source', async () => {
    const user = userEvent.setup();
    render(<WardObservationSettingsCard ward={ward} />);
    const field = (name: string) => document.getElementById(`interval-NORMAL_DELIVERY-${name}`)!;
    await user.type(field('fetalHeartRateMinutes'), '15');
    await user.type(field('fetalHeartRateSecondStageMinutes'), '5');
    await user.type(field('pulseMinutes'), '60');
    await user.type(field('bloodPressureMinutes'), '240');
    await user.type(field('temperatureMinutes'), '240');
    await user.type(screen.getByLabelText('Source and status of these settings'), 'provisional');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(updateWard).toHaveBeenCalledWith('ward-18', {
      glucoseHighlightLowMmolL: null,
      glucoseHighlightHighMmolL: null,
      observationIntervals: {
        NORMAL_DELIVERY: {
          ...blank,
          fetalHeartRateMinutes: 15,
          fetalHeartRateSecondStageMinutes: 5,
          pulseMinutes: 60,
          bloodPressureMinutes: 240,
          temperatureMinutes: 240,
        },
      },
      observationSettingsNote: 'provisional',
    });
  });

  it('shows settings saved earlier, including the source note', () => {
    render(
      <WardObservationSettingsCard
        ward={{
          ...ward,
          observationIntervals: { NORMAL_DELIVERY: { ...blank, pulseMinutes: 60 } },
          observationSettingsNote: 'provisional',
        }}
      />,
    );
    expect(document.getElementById('interval-NORMAL_DELIVERY-pulseMinutes')).toHaveValue(60);
    expect(screen.getByLabelText('Source and status of these settings')).toHaveValue('provisional');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});
