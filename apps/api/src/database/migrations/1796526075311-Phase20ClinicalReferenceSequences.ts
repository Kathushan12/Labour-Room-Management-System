import { MigrationInterface, QueryRunner } from 'typeorm';

// Care plan, emergency response, surgical review and delivery numbers come from sequences, so two
// records saved at the same moment never get the same number.
const SEQUENCES: Array<{ sequence: string; table: string; column: string }> = [
  {
    sequence: 'seq_care_plan_reference_number',
    table: 'clinical_care_plans',
    column: 'care_plan_reference_id',
  },
  {
    sequence: 'seq_emergency_response_reference_number',
    table: 'emergency_responses',
    column: 'response_reference_id',
  },
  {
    sequence: 'seq_surgical_review_reference_number',
    table: 'surgical_reviews',
    column: 'review_reference_id',
  },
  {
    sequence: 'seq_delivery_reference_number',
    table: 'deliveries',
    column: 'delivery_reference_id',
  },
];

export class Phase20ClinicalReferenceSequences1796526075311 implements MigrationInterface {
  name = 'Phase20ClinicalReferenceSequences1796526075311';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const { sequence, table, column } of SEQUENCES) {
      await queryRunner.query(`CREATE SEQUENCE IF NOT EXISTS "${sequence}" START WITH 1`);
      // Continue after the highest number already issued.
      await queryRunner.query(`
        SELECT setval(
          '${sequence}',
          COALESCE(
            (SELECT max(substring("${column}" from '-([0-9]+)$')::bigint) FROM "${table}"),
            0
          ) + 1,
          false
        )
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const { sequence } of SEQUENCES) {
      await queryRunner.query(`DROP SEQUENCE IF EXISTS "${sequence}"`);
    }
  }
}
