import { MigrationInterface, QueryRunner } from 'typeorm';

// SRS Appendix C item 3: observation intervals per care plan, set by the ward. Empty by default,
// so no new reminder shows until the ward has confirmed its intervals.
export class Phase24WardObservationIntervals1801796900000 implements MigrationInterface {
  name = 'Phase24WardObservationIntervals1801796900000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wards"
        ADD COLUMN "observation_intervals" JSONB NOT NULL DEFAULT '{}'::jsonb,
        ADD CONSTRAINT "chk_ward_observation_intervals_object"
          CHECK (jsonb_typeof("observation_intervals") = 'object');
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wards"
        DROP CONSTRAINT IF EXISTS "chk_ward_observation_intervals_object",
        DROP COLUMN IF EXISTS "observation_intervals";
    `);
  }
}
