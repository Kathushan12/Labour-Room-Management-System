import { MigrationInterface, QueryRunner } from 'typeorm';

// Records where the ward's glucose range and observation intervals came from (for example
// "provisional, confirm with ward staff"). Empty by default; nothing else changes.
export class Phase25WardObservationSettingsNote1801797000000 implements MigrationInterface {
  name = 'Phase25WardObservationSettingsNote1801797000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wards"
        ADD COLUMN "observation_settings_note" VARCHAR(200);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "wards" DROP COLUMN IF EXISTS "observation_settings_note";
    `);
  }
}
