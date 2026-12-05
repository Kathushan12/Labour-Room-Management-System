import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PushSubscriptionRequest, UserRole } from '@lrms/shared';
import { AuditLog, PushSubscription, RefreshSession } from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { ForbiddenError } from '../../src/common/errors/auth.errors.js';
import { EncryptionService } from '../../src/common/crypto/encryption.service.js';
import { BlindIndexService } from '../../src/common/crypto/blind-index.service.js';
import { PushSubscriptionService } from '../../src/modules/push/push-subscription.service.js';
import {
  asDataSource,
  asEntityManager,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  getVapidPublicKey: vi.fn<() => string | null>(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/modules/push/push.config.js', () => ({
  getVapidPublicKey: mocks.getVapidPublicKey,
}));

const TEST_AES_KEY = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const TEST_HMAC_KEY = 'push-subscription-test-hmac-key-at-least-32-chars';

const DOCTOR_ID = 'doctor-1';
const SESSION_ID = 'session-1';
const FAMILY_ID = 'family-1';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/fake-device-token-perera-001';
const P256DH = `B${'A'.repeat(86)}`;
const AUTH = 'k7Qm2xYpL9vR4tW1zN8sJw';

function actor(role: UserRole, id = DOCTOR_ID): RequestUser {
  return { id, role, sessionId: SESSION_ID, permissions: [] } as unknown as RequestUser;
}

const doctor = actor(UserRole.DOCTOR);
const context = {
  userAgent: 'Mozilla/5.0 (Linux; Android 14)',
  ipAddress: '10.0.0.5',
  requestId: 'r1',
};

function subscription(overrides: Partial<PushSubscriptionRequest> = {}): PushSubscriptionRequest {
  return {
    endpoint: ENDPOINT,
    expirationTime: null,
    keys: { p256dh: P256DH, auth: AUTH },
    ...overrides,
  };
}

describe('PushSubscriptionService', () => {
  let manager: FakeManager;
  let service: PushSubscriptionService;
  let blindIndex: BlindIndexService;

  beforeEach(() => {
    manager = createFakeManager();
    manager.save.mockImplementation(async (first: unknown, second?: unknown) => {
      const value = (second ?? first) as { id?: string; createdAt?: Date };
      value.id ??= `generated-${manager.save.mock.calls.length}`;
      value.createdAt ??= new Date('2026-12-05T05:00:00Z');
      return value;
    });
    manager.onFindOne(RefreshSession, () =>
      makeEntity(RefreshSession, { id: SESSION_ID, familyId: FAMILY_ID, userId: DOCTOR_ID }),
    );
    blindIndex = new BlindIndexService(TEST_HMAC_KEY);
    service = new PushSubscriptionService(
      asDataSource(createFakeDataSource(manager)),
      new EncryptionService(TEST_AES_KEY),
      blindIndex,
    );
    mocks.getVapidPublicKey.mockReset().mockReturnValue('BPublicKeyForTests');
  });

  describe.each([UserRole.NURSE, UserRole.ADMIN])('as %s', (role) => {
    const other = actor(role, 'staff-1');

    it('cannot read the VAPID public key', () => {
      expect(() => service.getVapidPublicKey(other)).toThrow(ForbiddenError);
    });

    it('cannot subscribe', async () => {
      await expect(service.subscribe(other, subscription(), context)).rejects.toMatchObject({
        statusCode: 403,
        code: 'PUSH_DOCTOR_ONLY',
      });
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('cannot unsubscribe', async () => {
      await expect(service.unsubscribe(other, ENDPOINT, context)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
      expect(manager.delete).not.toHaveBeenCalled();
    });
  });

  it('gives doctors the public key, or reports push as disabled', () => {
    expect(service.getVapidPublicKey(doctor)).toEqual({
      enabled: true,
      publicKey: 'BPublicKeyForTests',
    });

    mocks.getVapidPublicKey.mockReturnValue(null);
    expect(service.getVapidPublicKey(doctor)).toEqual({ enabled: false, publicKey: null });
  });

  it('stores a doctor subscription tied to the login session', async () => {
    const result = await service.subscribe(doctor, subscription(), context);

    const [saved] = manager.savedOf(PushSubscription);
    expect(saved).toMatchObject({
      userId: DOCTOR_ID,
      sessionFamilyId: FAMILY_ID,
      userAgent: context.userAgent,
      failureCount: 0,
      lastSuccessAt: null,
    });
    expect(result).toEqual({
      id: saved.id,
      createdAt: '2026-12-05T05:00:00.000Z',
      lastSuccessAt: null,
    });
    expect(manager.savedOf(AuditLog)).toEqual([
      expect.objectContaining({ action: 'PUSH_SUBSCRIPTION_REGISTERED', entityId: saved.id }),
    ]);
  });

  it('updates the existing row when the same endpoint subscribes again', async () => {
    let stored: PushSubscription | null = null;
    manager.onFindOne(PushSubscription, () => stored);

    await service.subscribe(doctor, subscription(), context);
    stored = manager.savedOf(PushSubscription)[0];
    stored.failureCount = 3;
    stored.lastSuccessAt = new Date('2026-12-05T04:00:00Z');

    await service.subscribe(doctor, subscription(), { ...context, userAgent: 'Chrome 131' });

    const createdRows = manager.create.mock.calls.filter(([target]) => target === PushSubscription);
    expect(createdRows).toHaveLength(1);
    const saves = manager.savedOf(PushSubscription);
    expect(saves).toHaveLength(2);
    expect(saves[1]).toBe(stored);
    expect(saves[1]).toMatchObject({
      userAgent: 'Chrome 131',
      failureCount: 0,
      lastSuccessAt: new Date('2026-12-05T04:00:00Z'),
    });
    expect(manager.savedOf(AuditLog)).toHaveLength(1);
  });

  it('hands an endpoint to the doctor now signed in on that browser', async () => {
    const previous = makeEntity(PushSubscription, {
      id: 'sub-1',
      userId: 'doctor-2',
      sessionFamilyId: 'family-2',
      lastSuccessAt: new Date('2026-12-05T04:00:00Z'),
    });
    manager.onFindOne(PushSubscription, () => previous);

    await service.subscribe(doctor, subscription(), context);

    expect(previous).toMatchObject({
      userId: DOCTOR_ID,
      sessionFamilyId: FAMILY_ID,
      lastSuccessAt: null,
    });
    expect(manager.savedOf(AuditLog)[0]).toMatchObject({
      details: expect.objectContaining({ previousOwnerReplaced: true }),
    });
  });

  it('retries once when a concurrent request inserted the same endpoint first', async () => {
    const transaction = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('duplicate key'), { code: '23505' }))
      .mockImplementation(async (work: (tm: FakeManager) => Promise<unknown>) => work(manager));
    const dataSource = { ...createFakeDataSource(manager), transaction };
    service = new PushSubscriptionService(
      asDataSource(dataSource),
      new EncryptionService(TEST_AES_KEY),
      blindIndex,
    );

    await service.subscribe(doctor, subscription(), context);

    expect(transaction).toHaveBeenCalledTimes(2);
    expect(manager.savedOf(PushSubscription)).toHaveLength(1);
  });

  it('stores the endpoint and keys only in encrypted form', async () => {
    await service.subscribe(doctor, subscription(), context);
    const [saved] = manager.savedOf(PushSubscription);

    const plaintextValues = [ENDPOINT, P256DH, AUTH];
    for (const value of Object.values(saved)) {
      if (typeof value === 'string') expect(plaintextValues).not.toContain(value);
      if (Buffer.isBuffer(value)) {
        for (const plain of plaintextValues) {
          expect(value.includes(Buffer.from(plain, 'utf8'))).toBe(false);
        }
      }
    }
    expect(saved.endpointNonce).toHaveLength(12);
    expect(saved.authSecretAuthTag).toHaveLength(16);
    expect(
      saved.endpointHash.equals(blindIndex.computeBlindIndex(ENDPOINT, 'push_endpoint')!),
    ).toBe(true);
    expect(service.decrypt(saved)).toEqual({
      endpoint: ENDPOINT,
      keys: { p256dh: P256DH, auth: AUTH },
    });
  });

  it('removes only the requesting doctor subscription for that endpoint', async () => {
    manager.onFindOne(PushSubscription, () => makeEntity(PushSubscription, { id: 'sub-1' }));

    await expect(service.unsubscribe(doctor, ENDPOINT, context)).resolves.toEqual({
      removed: true,
    });

    const lookup = manager.findOne.mock.calls.find(([target]) => target === PushSubscription);
    expect(lookup?.[1]).toMatchObject({ where: { userId: DOCTOR_ID } });
    expect(manager.delete).toHaveBeenCalledWith(PushSubscription, { id: 'sub-1' });
    expect(manager.savedOf(AuditLog)[0]).toMatchObject({ action: 'PUSH_SUBSCRIPTION_REMOVED' });
  });

  it('reports nothing removed for an unknown endpoint', async () => {
    await expect(service.unsubscribe(doctor, ENDPOINT, context)).resolves.toEqual({
      removed: false,
    });
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('removes subscriptions by session family or for the whole account', async () => {
    const tm = asEntityManager(manager);

    await service.removeForSessionFamily(FAMILY_ID, tm);
    await service.removeAllForUser(DOCTOR_ID, tm);

    expect(manager.delete).toHaveBeenNthCalledWith(1, PushSubscription, {
      sessionFamilyId: FAMILY_ID,
    });
    expect(manager.delete).toHaveBeenNthCalledWith(2, PushSubscription, { userId: DOCTOR_ID });
  });
});
