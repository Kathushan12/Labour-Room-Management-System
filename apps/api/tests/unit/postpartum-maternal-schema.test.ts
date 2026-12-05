import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BladderStatus, LochiaAmount, LochiaType, UterineTone } from '@lrms/shared';
import { createPostpartumMaternalAssessmentSchema } from '../../src/modules/postpartum-delivery/delivery.schemas.js';

const migration = fs.readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/database/migrations/1732400000000-Phase12DeliveryNewbornPostpartum.ts',
  ),
  'utf8',
);

function checkValues(constraint: string): string[] {
  const match = migration.match(new RegExp(`"${constraint}" CHECK \\([^)]*IN \\(([^)]*)\\)`));
  if (!match) throw new Error(`constraint ${constraint} not found`);
  return match[1].split(',').map((v) => v.trim().replace(/'/g, ''));
}

describe('Postpartum maternal assessment schema', () => {
  it.each([
    ['chk_ppm_bladder', BladderStatus],
    ['chk_ppm_uterine_tone', UterineTone],
    ['chk_ppm_lochia_amount', LochiaAmount],
    ['chk_ppm_lochia_type', LochiaType],
  ])('accepts exactly the values the database allows for %s', (constraint, values) => {
    expect(Object.values(values).sort()).toEqual(checkValues(constraint).sort());
  });

  it.each(Object.values(BladderStatus))('accepts bladder status %s', (bladderStatus) => {
    expect(createPostpartumMaternalAssessmentSchema.safeParse({ bladderStatus }).success).toBe(
      true,
    );
  });

  it('accepts a missing or empty bladder status', () => {
    expect(createPostpartumMaternalAssessmentSchema.safeParse({}).success).toBe(true);
    expect(
      createPostpartumMaternalAssessmentSchema.safeParse({ bladderStatus: null }).success,
    ).toBe(true);
  });

  it('rejects free text with a clear message instead of reaching the database', () => {
    const result = createPostpartumMaternalAssessmentSchema.safeParse({
      bladderStatus: 'Voided spontaneously',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toMatch(/^Bladder status must be one of/);
  });
});
