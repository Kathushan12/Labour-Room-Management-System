import { DataSource, EntityManager } from 'typeorm';
import {
  PushSubscriptionDto,
  PushSubscriptionRequest,
  PushUnsubscribeResponse,
  UserRole,
  VapidPublicKeyResponse,
} from '@lrms/shared';
import { AppDataSource } from '../../config/database.js';
import { AuditLog, PushSubscription, RefreshSession } from '../../database/entities/index.js';
import type { RequestUser } from '../../common/middleware/auth.middleware.js';
import { ForbiddenError } from '../../common/errors/auth.errors.js';
import { EncryptionService, encryptionService } from '../../common/crypto/encryption.service.js';
import { BlindIndexService, blindIndexService } from '../../common/crypto/blind-index.service.js';
import { getVapidPublicKey } from './push.config.js';

const USER_AGENT_MAX_LENGTH = 512;
const UNIQUE_VIOLATION = '23505';

export interface PushRequestContext {
  userAgent: string | null;
  ipAddress: string | null;
  requestId: string | null;
}

/** Decrypted subscription in the shape web-push expects. */
export interface WebPushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

function stripPadding(value: string): string {
  return value.replace(/=+$/, '');
}

function toDto(record: PushSubscription): PushSubscriptionDto {
  return {
    id: record.id,
    createdAt: record.createdAt.toISOString(),
    lastSuccessAt: record.lastSuccessAt ? record.lastSuccessAt.toISOString() : null,
  };
}

export class PushSubscriptionService {
  constructor(
    private dataSource: DataSource = AppDataSource,
    private encryption: EncryptionService = encryptionService,
    private blindIndex: BlindIndexService = blindIndexService,
  ) {}

  // Only doctors receive escalation alerts on their phones.
  private assertDoctor(actor: RequestUser): void {
    if (actor.role !== UserRole.DOCTOR) {
      throw new ForbiddenError(
        'Only doctors can register devices for alert notifications',
        'PUSH_DOCTOR_ONLY',
      );
    }
  }

  private hashEndpoint(endpoint: string): Buffer {
    return this.blindIndex.computeBlindIndex(endpoint, 'push_endpoint')!;
  }

  getVapidPublicKey(actor: RequestUser): VapidPublicKeyResponse {
    this.assertDoctor(actor);
    const publicKey = getVapidPublicKey();
    return { enabled: publicKey !== null, publicKey };
  }

  /**
   * Registers this browser for the doctor, or refreshes it if the endpoint is already known.
   * An endpoint belongs to one browser, so a second doctor signing in there takes it over.
   */
  async subscribe(
    actor: RequestUser,
    input: PushSubscriptionRequest,
    context: PushRequestContext,
  ): Promise<PushSubscriptionDto> {
    this.assertDoctor(actor);
    try {
      return await this.upsert(actor, input, context);
    } catch (err) {
      // Two requests registered the same new endpoint at once; the retry finds the row.
      if ((err as { code?: string }).code !== UNIQUE_VIOLATION) throw err;
      return this.upsert(actor, input, context);
    }
  }

  private upsert(
    actor: RequestUser,
    input: PushSubscriptionRequest,
    context: PushRequestContext,
  ): Promise<PushSubscriptionDto> {
    const endpointHash = this.hashEndpoint(input.endpoint);

    return this.dataSource.transaction(async (manager) => {
      const session = await manager.findOne(RefreshSession, { where: { id: actor.sessionId } });
      const existing = await manager.findOne(PushSubscription, {
        where: { endpointHash },
        lock: { mode: 'pessimistic_write' },
      });

      const endpoint = this.encryption.encrypt(input.endpoint);
      const p256dh = this.encryption.encrypt(stripPadding(input.keys.p256dh));
      const authSecret = this.encryption.encrypt(stripPadding(input.keys.auth));
      const changedOwner = !existing || existing.userId !== actor.id;

      const record = existing ?? manager.create(PushSubscription, { endpointHash });
      Object.assign(record, {
        userId: actor.id,
        sessionFamilyId: session?.familyId ?? null,
        endpointCiphertext: endpoint.ciphertext,
        endpointNonce: endpoint.nonce,
        endpointAuthTag: endpoint.authTag,
        p256dhCiphertext: p256dh.ciphertext,
        p256dhNonce: p256dh.nonce,
        p256dhAuthTag: p256dh.authTag,
        authSecretCiphertext: authSecret.ciphertext,
        authSecretNonce: authSecret.nonce,
        authSecretAuthTag: authSecret.authTag,
        keyVersion: endpoint.keyVersion,
        userAgent: context.userAgent?.slice(0, USER_AGENT_MAX_LENGTH) ?? null,
        failureCount: 0,
        lastSuccessAt: changedOwner ? null : record.lastSuccessAt,
      });
      const saved = await manager.save(PushSubscription, record);

      if (changedOwner) {
        await manager.save(
          manager.create(AuditLog, {
            userId: actor.id,
            action: 'PUSH_SUBSCRIPTION_REGISTERED',
            entityName: 'PushSubscription',
            entityId: saved.id,
            ipAddress: context.ipAddress,
            details: { requestId: context.requestId, previousOwnerReplaced: Boolean(existing) },
          }),
        );
      }

      return toDto(saved);
    });
  }

  async unsubscribe(
    actor: RequestUser,
    endpoint: string,
    context: PushRequestContext,
  ): Promise<PushUnsubscribeResponse> {
    this.assertDoctor(actor);
    const endpointHash = this.hashEndpoint(endpoint);

    return this.dataSource.transaction(async (manager) => {
      const existing = await manager.findOne(PushSubscription, {
        where: { endpointHash, userId: actor.id },
      });
      if (!existing) return { removed: false };

      await manager.delete(PushSubscription, { id: existing.id });
      await manager.save(
        manager.create(AuditLog, {
          userId: actor.id,
          action: 'PUSH_SUBSCRIPTION_REMOVED',
          entityName: 'PushSubscription',
          entityId: existing.id,
          ipAddress: context.ipAddress,
          details: { requestId: context.requestId, reason: 'USER_UNSUBSCRIBED' },
        }),
      );
      return { removed: true };
    });
  }

  /** Logout: forget only the device signed in with this session family. */
  async removeForSessionFamily(
    familyId: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<number> {
    const result = await manager.delete(PushSubscription, { sessionFamilyId: familyId });
    return result.affected ?? 0;
  }

  /** Deactivation, role change, password change or reset: forget every device. */
  async removeAllForUser(
    userId: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<number> {
    const result = await manager.delete(PushSubscription, { userId });
    return result.affected ?? 0;
  }

  decrypt(record: PushSubscription): WebPushTarget {
    return {
      endpoint: this.encryption.decrypt({
        ciphertext: record.endpointCiphertext,
        nonce: record.endpointNonce,
        authTag: record.endpointAuthTag,
      }),
      keys: {
        p256dh: this.encryption.decrypt({
          ciphertext: record.p256dhCiphertext,
          nonce: record.p256dhNonce,
          authTag: record.p256dhAuthTag,
        }),
        auth: this.encryption.decrypt({
          ciphertext: record.authSecretCiphertext,
          nonce: record.authSecretNonce,
          authTag: record.authSecretAuthTag,
        }),
      },
    };
  }
}

export const pushSubscriptionService = new PushSubscriptionService();
