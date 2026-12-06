import { MigrationInterface, QueryRunner } from 'typeorm';

// Ward decision: doctors get 180 seconds to acknowledge an alert before it is flagged as timed out,
// matching the 3-minute target in the alert reports. Wards still on the old 120-second default move
// to 180; a value an admin chose deliberately is kept.
export class Phase21AlertTimeout1801796600000 implements MigrationInterface {
  name = 'Phase21AlertTimeout1801796600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wards" ALTER COLUMN "alert_timeout_seconds" SET DEFAULT 180`,
    );
    await queryRunner.query(
      `UPDATE "wards" SET "alert_timeout_seconds" = 180 WHERE "alert_timeout_seconds" = 120`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wards" ALTER COLUMN "alert_timeout_seconds" SET DEFAULT 120`,
    );
  }
}
