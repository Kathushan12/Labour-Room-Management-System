import { describe, expect, it } from 'vitest';
import {
  colomboInputToIso,
  formatColomboDate,
  formatColomboDateTime,
  formatColomboTime,
  formatColomboTimeWithSeconds,
  toColomboInput,
} from '../../src/lib/datetime.js';

// 23:45 UTC on 5 Dec is 05:15 on 6 Dec in Colombo (UTC+05:30).
const LATE_UTC = '2026-12-05T23:45:30.000Z';

describe('Colombo time display', () => {
  it('shows 24-hour Colombo time, crossing midnight correctly', () => {
    expect(formatColomboTime(LATE_UTC)).toBe('05:15');
    expect(formatColomboTimeWithSeconds(LATE_UTC)).toBe('05:15:30');
    expect(formatColomboDate(LATE_UTC)).toBe('06/12/2026');
    expect(formatColomboDateTime(LATE_UTC)).toBe('06/12/2026, 05:15');
  });

  it('never shows AM or PM', () => {
    expect(formatColomboTime('2026-12-06T10:00:00Z')).toBe('15:30');
  });
});

describe('datetime-local inputs', () => {
  it('fills the input with Colombo wall-clock time', () => {
    expect(toColomboInput(LATE_UTC)).toBe('2026-12-06T05:15');
    expect(toColomboInput(new Date('2026-12-06T18:29:00Z'))).toBe('2026-12-06T23:59');
  });

  it('reads the input back as UTC', () => {
    expect(colomboInputToIso('2026-12-06T05:15')).toBe('2026-12-05T23:45:00.000Z');
  });

  it('round-trips a value to the minute', () => {
    const value = '2026-12-31T23:30';
    expect(toColomboInput(colomboInputToIso(value))).toBe(value);
  });
});
