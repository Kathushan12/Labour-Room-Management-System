import { MigrationInterface, QueryRunner } from 'typeorm';

// REQ-2.2: one bed status column (AVAILABLE, OCCUPIED, CLEANING, OUT_OF_SERVICE) replaces the
// functioning, occupancy and cleaning columns. Whether cleaning has started is read from the open
// row in bed_cleaning_records, so down() can rebuild the old columns.
export class Phase22SingleBedStatus1801796700000 implements MigrationInterface {
  name = 'Phase22SingleBedStatus1801796700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "lrms_bed_status" AS ENUM ('AVAILABLE', 'OCCUPIED', 'CLEANING', 'OUT_OF_SERVICE');

      ALTER TABLE "beds" ADD COLUMN "status" "lrms_bed_status";

      UPDATE "beds" b SET "status" = (CASE
        WHEN b."functioning_status" = 'OUT_OF_SERVICE' THEN 'OUT_OF_SERVICE'
        WHEN b."occupancy_status" = 'OCCUPIED' OR EXISTS (
          SELECT 1 FROM "bed_allocation_history" h WHERE h."bed_id" = b."id" AND h."released_at" IS NULL
        ) THEN 'OCCUPIED'
        WHEN b."occupancy_status" = 'CLEANING' OR b."cleaning_status" <> 'CLEAN' THEN 'CLEANING'
        ELSE 'AVAILABLE'
      END)::"lrms_bed_status";

      ALTER TABLE "beds"
        ALTER COLUMN "status" SET NOT NULL,
        ALTER COLUMN "status" SET DEFAULT 'AVAILABLE';
      CREATE INDEX "idx_beds_status" ON "beds" ("status");

      ALTER TABLE "bed_status_history"
        ADD COLUMN "previous_status" "lrms_bed_status",
        ADD COLUMN "new_status" "lrms_bed_status";

      UPDATE "bed_status_history" SET
        "previous_status" = (CASE
          WHEN "previous_functioning_status" = 'OUT_OF_SERVICE' THEN 'OUT_OF_SERVICE'
          WHEN "previous_occupancy_status" IN ('AVAILABLE', 'OCCUPIED', 'CLEANING') THEN "previous_occupancy_status"
        END)::"lrms_bed_status",
        "new_status" = (CASE
          WHEN "new_functioning_status" = 'OUT_OF_SERVICE' THEN 'OUT_OF_SERVICE'
          WHEN "new_occupancy_status" IN ('OCCUPIED', 'CLEANING') THEN "new_occupancy_status"
          ELSE 'AVAILABLE'
        END)::"lrms_bed_status";
    `);

    // A bed taken out of service while it still needed cleaning goes back to CLEANING when it is
    // restored; the old history did not record that, so carry it over from cleaning_status.
    await queryRunner.query(`
      UPDATE "bed_status_history" h SET "previous_status" = 'CLEANING'
      FROM "beds" b
      WHERE h."bed_id" = b."id"
        AND b."functioning_status" = 'OUT_OF_SERVICE'
        AND b."cleaning_status" <> 'CLEAN'
        AND h."id" = (
          SELECT h2."id" FROM "bed_status_history" h2
          WHERE h2."bed_id" = b."id" AND h2."new_status" = 'OUT_OF_SERVICE'
          ORDER BY h2."created_at" DESC LIMIT 1
        );
    `);

    await queryRunner.query(`
      ALTER TABLE "bed_status_history" ALTER COLUMN "new_status" SET NOT NULL;
      ALTER TABLE "bed_status_history"
        DROP COLUMN "previous_functioning_status",
        DROP COLUMN "new_functioning_status",
        DROP COLUMN "previous_occupancy_status",
        DROP COLUMN "new_occupancy_status";

      ALTER TABLE "beds" DROP CONSTRAINT IF EXISTS "chk_bed_functioning_not_occupied";
      ALTER TABLE "beds" DROP CONSTRAINT IF EXISTS "chk_bed_cleaning_status";
      DROP INDEX IF EXISTS "idx_beds_functioning_status";
      DROP INDEX IF EXISTS "idx_beds_occupancy_status";
      DROP INDEX IF EXISTS "idx_beds_cleaning_status";
      ALTER TABLE "beds"
        DROP COLUMN "functioning_status",
        DROP COLUMN "occupancy_status",
        DROP COLUMN "cleaning_status";

      DROP TYPE IF EXISTS "lrms_bed_functioning_status";
      DROP TYPE IF EXISTS "lrms_bed_occupancy_status";
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE "lrms_bed_functioning_status" AS ENUM ('FUNCTIONING', 'OUT_OF_SERVICE');
      CREATE TYPE "lrms_bed_occupancy_status" AS ENUM ('AVAILABLE', 'OCCUPIED', 'CLEANING');

      ALTER TABLE "beds"
        ADD COLUMN "functioning_status" "lrms_bed_functioning_status" NOT NULL DEFAULT 'FUNCTIONING',
        ADD COLUMN "occupancy_status" "lrms_bed_occupancy_status" NOT NULL DEFAULT 'AVAILABLE',
        ADD COLUMN "cleaning_status" VARCHAR(30) NOT NULL DEFAULT 'CLEAN';

      UPDATE "beds" b SET
        "functioning_status" = (CASE WHEN b."status" = 'OUT_OF_SERVICE' THEN 'OUT_OF_SERVICE' ELSE 'FUNCTIONING' END)::"lrms_bed_functioning_status",
        "occupancy_status" = (CASE
          WHEN b."status" = 'OCCUPIED' THEN 'OCCUPIED'
          WHEN b."status" = 'CLEANING' AND EXISTS (
            SELECT 1 FROM "bed_cleaning_records" c WHERE c."bed_id" = b."id" AND c."status" = 'IN_PROGRESS'
          ) THEN 'CLEANING'
          ELSE 'AVAILABLE'
        END)::"lrms_bed_occupancy_status",
        "cleaning_status" = CASE
          WHEN b."status" <> 'CLEANING' THEN 'CLEAN'
          WHEN EXISTS (
            SELECT 1 FROM "bed_cleaning_records" c WHERE c."bed_id" = b."id" AND c."status" = 'IN_PROGRESS'
          ) THEN 'IN_PROGRESS'
          ELSE 'CLEANING_REQUIRED'
        END;

      ALTER TABLE "beds" ADD CONSTRAINT "chk_bed_functioning_not_occupied"
        CHECK (NOT (functioning_status = 'OUT_OF_SERVICE' AND occupancy_status = 'OCCUPIED'));
      ALTER TABLE "beds" ADD CONSTRAINT "chk_bed_cleaning_status"
        CHECK ("cleaning_status" IN ('CLEAN', 'CLEANING_REQUIRED', 'IN_PROGRESS'));
      CREATE INDEX "idx_beds_functioning_status" ON "beds" ("functioning_status");
      CREATE INDEX "idx_beds_occupancy_status" ON "beds" ("occupancy_status");
      CREATE INDEX "idx_beds_cleaning_status" ON "beds" ("cleaning_status");

      ALTER TABLE "bed_status_history"
        ADD COLUMN "previous_functioning_status" VARCHAR(30),
        ADD COLUMN "new_functioning_status" VARCHAR(30),
        ADD COLUMN "previous_occupancy_status" VARCHAR(30),
        ADD COLUMN "new_occupancy_status" VARCHAR(30);

      UPDATE "bed_status_history" SET
        "previous_functioning_status" = CASE
          WHEN "previous_status" IS NULL THEN NULL
          WHEN "previous_status" = 'OUT_OF_SERVICE' THEN 'OUT_OF_SERVICE'
          ELSE 'FUNCTIONING'
        END,
        "previous_occupancy_status" = CASE
          WHEN "previous_status" IS NULL THEN NULL
          WHEN "previous_status" = 'OUT_OF_SERVICE' THEN 'AVAILABLE'
          ELSE "previous_status"::text
        END,
        "new_functioning_status" = CASE WHEN "new_status" = 'OUT_OF_SERVICE' THEN 'OUT_OF_SERVICE' ELSE 'FUNCTIONING' END,
        "new_occupancy_status" = CASE WHEN "new_status" = 'OUT_OF_SERVICE' THEN 'AVAILABLE' ELSE "new_status"::text END;

      ALTER TABLE "bed_status_history"
        ALTER COLUMN "new_functioning_status" SET NOT NULL,
        ALTER COLUMN "new_occupancy_status" SET NOT NULL,
        DROP COLUMN "previous_status",
        DROP COLUMN "new_status";

      DROP INDEX IF EXISTS "idx_beds_status";
      ALTER TABLE "beds" DROP COLUMN "status";
      DROP TYPE IF EXISTS "lrms_bed_status";
    `);
  }
}
