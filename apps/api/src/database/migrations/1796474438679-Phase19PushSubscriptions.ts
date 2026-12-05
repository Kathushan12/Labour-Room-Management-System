import { MigrationInterface, QueryRunner } from 'typeorm';

// Web Push subscriptions for doctors' devices. Endpoint and keys are AES-256-GCM encrypted;
// endpoint_hash (HMAC) is the lookup and uniqueness key.
export class Phase19PushSubscriptions1796474438679 implements MigrationInterface {
  name = 'Phase19PushSubscriptions1796474438679';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "push_subscriptions" (
        "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "user_id" UUID NOT NULL,
        "session_family_id" UUID,
        "endpoint_hash" BYTEA NOT NULL,
        "endpoint_ciphertext" BYTEA NOT NULL,
        "endpoint_nonce" BYTEA NOT NULL,
        "endpoint_auth_tag" BYTEA NOT NULL,
        "p256dh_ciphertext" BYTEA NOT NULL,
        "p256dh_nonce" BYTEA NOT NULL,
        "p256dh_auth_tag" BYTEA NOT NULL,
        "auth_secret_ciphertext" BYTEA NOT NULL,
        "auth_secret_nonce" BYTEA NOT NULL,
        "auth_secret_auth_tag" BYTEA NOT NULL,
        "key_version" VARCHAR(10) NOT NULL DEFAULT 'v1',
        "user_agent" VARCHAR(512),
        "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "last_success_at" TIMESTAMPTZ,
        "failure_count" INTEGER NOT NULL DEFAULT 0,
        CONSTRAINT "fk_push_subscriptions_user" FOREIGN KEY ("user_id")
          REFERENCES "users" ("id") ON DELETE CASCADE,
        CONSTRAINT "chk_push_subscriptions_failure_count" CHECK ("failure_count" >= 0)
      );

      CREATE UNIQUE INDEX IF NOT EXISTS "uq_push_subscriptions_endpoint_hash"
        ON "push_subscriptions" ("endpoint_hash");
      CREATE INDEX IF NOT EXISTS "idx_push_subscriptions_user_id"
        ON "push_subscriptions" ("user_id");
      CREATE INDEX IF NOT EXISTS "idx_push_subscriptions_session_family_id"
        ON "push_subscriptions" ("session_family_id");
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "push_subscriptions"`);
  }
}
