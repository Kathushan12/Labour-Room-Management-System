import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { AnalyticsDateRangePreset } from '@lrms/shared';
import { AnalyticsRepository } from '../../src/modules/analytics/analytics.repository.js';
import { elapsedHours } from '../../src/modules/analytics/analytics.date-range.js';

const HOUR = 3600 * 1000;
const NOW = new Date('2026-12-06T06:30:00.000Z');
const MONTH_START = new Date('2026-11-30T18:30:00.000Z'); // 1 Dec 00:00 Colombo
const MONTH_END = new Date('2026-12-31T18:30:00.000Z');

// Five functioning beds, 60 bed-hours occupied so far this month.
function fakeDataSource(): DataSource {
  const query = vi.fn(async (sql: string) => {
    if (sql.includes('total_installed_beds')) {
      return [
        {
          total_installed_beds: 7,
          functioning_beds: 5,
          out_of_service_beds: 2,
          occupied_beds: 1,
          available_beds: 4,
          cleaning_req_beds: 0,
          cleaning_prog_beds: 0,
        },
      ];
    }
    if (sql.includes('as occupied_hours') && sql.includes('FROM bed_allocation_history')) {
      return [{ occupied_hours: '60' }];
    }
    if (sql.includes('LEFT JOIN bed_allocation_history')) {
      return [
        {
          bed_id: 'b1',
          bed_number: 'BED-01',
          is_active: true,
          current_status: 'OCCUPIED',
          allocations_count: 2,
          occupied_hours: '60',
        },
      ];
    }
    return [];
  });
  return {
    createQueryRunner: () => ({ query, release: vi.fn() }),
  } as unknown as DataSource;
}

const range = {
  current: {
    startDate: MONTH_START,
    endDate: MONTH_END,
    preset: AnalyticsDateRangePreset.THIS_MONTH,
    timezone: 'Asia/Colombo',
  },
  previous: { startDate: new Date('2026-10-31T18:30:00.000Z'), endDate: MONTH_START },
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('bed occupancy over a period that has not ended (REQ-9.2)', () => {
  it('counts only the hours already passed', () => {
    expect(elapsedHours({ startDate: MONTH_START, endDate: MONTH_END })).toBe(132);
    expect(
      elapsedHours({
        startDate: MONTH_START,
        endDate: new Date(MONTH_START.getTime() + 24 * HOUR),
      }),
    ).toBe(24);
    expect(elapsedHours({ startDate: new Date(NOW.getTime() + HOUR), endDate: MONTH_END })).toBe(0);
  });

  it('divides occupied bed-hours by the bed-hours elapsed so far, not the whole month', async () => {
    const repo = new AnalyticsRepository(fakeDataSource());
    const result = await repo.getBedUtilizationAnalytics(range as never);
    // 60 occupied hours / (5 beds x 132 elapsed hours) = 9.1 %, not 60 / (5 x 744) = 1.6 %
    expect(result.timeWeightedOccupancyRate).toBe(9.1);
    expect(result.bedUtilizationList[0].occupancyPercentage).toBe(45.5);
  });
});
