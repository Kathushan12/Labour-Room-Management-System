import { EntityManager } from 'typeorm';
import { getColomboParts } from '../modules/analytics/analytics.date-range.js';

export type ReferenceSequence =
  | 'seq_care_plan_reference_number'
  | 'seq_emergency_response_reference_number'
  | 'seq_surgical_review_reference_number'
  | 'seq_delivery_reference_number';

/** Next value of a reference sequence; safe when several records are saved at once. */
export async function nextReferenceNumber(
  manager: EntityManager,
  sequence: ReferenceSequence,
): Promise<string> {
  const rows = (await manager.query(`SELECT nextval('${sequence}') AS seq_val`)) as Array<{
    seq_val: string | number;
  }>;
  const value = Number(rows[0]?.seq_val ?? 0);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Failed to obtain a reference number from ${sequence}`);
  }
  return String(value).padStart(4, '0');
}

/** YYYYMM in Asia/Colombo. */
export function colomboYearMonth(now: Date = new Date()): string {
  const { year, month } = getColomboParts(now);
  return `${year}${String(month).padStart(2, '0')}`;
}

/** YYYYMMDD in Asia/Colombo. */
export function colomboYearMonthDay(now: Date = new Date()): string {
  const { day } = getColomboParts(now);
  return `${colomboYearMonth(now)}${String(day).padStart(2, '0')}`;
}
