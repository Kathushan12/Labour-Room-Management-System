import { MigrationInterface, QueryRunner } from 'typeorm';

// ESC-YYYYMM-NNNN numbers come from a sequence, so simultaneous escalations never collide.
export class Phase18EscalationReferenceSequence1796457631362 implements MigrationInterface {
  name = 'Phase18EscalationReferenceSequence1796457631362';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE SEQUENCE IF NOT EXISTS "seq_escalation_reference_number"
      START WITH 1
      INCREMENT BY 1
      NO MINVALUE
      NO MAXVALUE
      NO CYCLE
    `);
    // Continue after the highest number already issued.
    await queryRunner.query(`
      SELECT setval(
        'seq_escalation_reference_number',
        COALESCE(
          (SELECT max(substring("escalation_reference_id" from '-([0-9]+)$')::bigint)
             FROM "clinical_escalations"),
          0
        ) + 1,
        false
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP SEQUENCE IF EXISTS "seq_escalation_reference_number"`);
  }
}
