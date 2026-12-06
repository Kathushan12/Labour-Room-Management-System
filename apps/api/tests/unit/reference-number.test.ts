import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';
import {
  colomboYearMonth,
  colomboYearMonthDay,
  nextReferenceNumber,
} from '../../src/common/reference-number.js';

describe('reference numbers', () => {
  it('take the next sequence value, padded to four digits', async () => {
    const query = vi.fn(async () => [{ seq_val: '7' }]);
    const manager = { query } as unknown as EntityManager;
    expect(await nextReferenceNumber(manager, 'seq_delivery_reference_number')).toBe('0007');
    expect(query).toHaveBeenCalledWith(
      `SELECT nextval('seq_delivery_reference_number') AS seq_val`,
    );
  });

  it('fail loudly instead of issuing a blank number', async () => {
    const manager = { query: async () => [] } as unknown as EntityManager;
    await expect(nextReferenceNumber(manager, 'seq_care_plan_reference_number')).rejects.toThrow(
      /reference number/,
    );
  });

  it('use the Colombo date, which is ahead of UTC', () => {
    const lateUtc = new Date('2026-11-30T19:00:00Z'); // 00:30 on 1 December in Colombo
    expect(colomboYearMonth(lateUtc)).toBe('202612');
    expect(colomboYearMonthDay(lateUtc)).toBe('20261201');
  });
});
