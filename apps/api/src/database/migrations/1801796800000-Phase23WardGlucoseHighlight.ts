import { MigrationInterface, QueryRunner } from 'typeorm';

// SRS Appendix C item 2: the ward sets its own blood glucose range (mmol/L). Both limits start
// empty, so nothing is highlighted until the ward has confirmed the numbers.
export class Phase23WardGlucoseHighlight1801796800000 implements MigrationInterface {
  name = 'Phase23WardGlucoseHighlight1801796800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wards"
        ADD COLUMN "glucose_highlight_low_mmol_l" NUMERIC(4,1),
        ADD COLUMN "glucose_highlight_high_mmol_l" NUMERIC(4,1),
        ADD CONSTRAINT "chk_ward_glucose_highlight_range" CHECK (
          ("glucose_highlight_low_mmol_l" IS NULL OR "glucose_highlight_low_mmol_l" BETWEEN 0.5 AND 50)
          AND ("glucose_highlight_high_mmol_l" IS NULL OR "glucose_highlight_high_mmol_l" BETWEEN 0.5 AND 50)
          AND ("glucose_highlight_low_mmol_l" IS NULL OR "glucose_highlight_high_mmol_l" IS NULL
               OR "glucose_highlight_low_mmol_l" < "glucose_highlight_high_mmol_l")
        );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wards"
        DROP CONSTRAINT IF EXISTS "chk_ward_glucose_highlight_range",
        DROP COLUMN IF EXISTS "glucose_highlight_low_mmol_l",
        DROP COLUMN IF EXISTS "glucose_highlight_high_mmol_l";
    `);
  }
}
