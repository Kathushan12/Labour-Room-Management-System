import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import type { User } from './User.js';

@Entity('push_subscriptions')
export class PushSubscription {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  @Index('idx_push_subscriptions_user_id')
  userId!: string;

  // Refresh-token family of the login that registered this device, so logout removes only it.
  @Column({ name: 'session_family_id', type: 'uuid', nullable: true })
  @Index('idx_push_subscriptions_session_family_id')
  sessionFamilyId!: string | null;

  // HMAC of the endpoint: lookups and uniqueness without storing the URL in clear.
  @Column({ name: 'endpoint_hash', type: 'bytea' })
  @Index('uq_push_subscriptions_endpoint_hash', { unique: true })
  endpointHash!: Buffer;

  @Column({ name: 'endpoint_ciphertext', type: 'bytea' })
  endpointCiphertext!: Buffer;

  @Column({ name: 'endpoint_nonce', type: 'bytea' })
  endpointNonce!: Buffer;

  @Column({ name: 'endpoint_auth_tag', type: 'bytea' })
  endpointAuthTag!: Buffer;

  @Column({ name: 'p256dh_ciphertext', type: 'bytea' })
  p256dhCiphertext!: Buffer;

  @Column({ name: 'p256dh_nonce', type: 'bytea' })
  p256dhNonce!: Buffer;

  @Column({ name: 'p256dh_auth_tag', type: 'bytea' })
  p256dhAuthTag!: Buffer;

  @Column({ name: 'auth_secret_ciphertext', type: 'bytea' })
  authSecretCiphertext!: Buffer;

  @Column({ name: 'auth_secret_nonce', type: 'bytea' })
  authSecretNonce!: Buffer;

  @Column({ name: 'auth_secret_auth_tag', type: 'bytea' })
  authSecretAuthTag!: Buffer;

  @Column({ name: 'key_version', type: 'varchar', length: 10, default: 'v1' })
  keyVersion!: string;

  @Column({ name: 'user_agent', type: 'varchar', length: 512, nullable: true })
  userAgent!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'last_success_at', type: 'timestamptz', nullable: true })
  lastSuccessAt!: Date | null;

  @Column({ name: 'failure_count', type: 'integer', default: 0 })
  failureCount!: number;

  @ManyToOne('User', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;
}
