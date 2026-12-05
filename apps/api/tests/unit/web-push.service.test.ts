import { beforeEach, describe, expect, it, vi } from 'vitest';
import webpush from 'web-push';
import { PushSubscription } from '../../src/database/entities/index.js';
import type { PushSubscriptionService } from '../../src/modules/push/push-subscription.service.js';
import { EscalationPushPayload, WebPushService } from '../../src/modules/push/web-push.service.js';
import {
  asDataSource,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/common/logging/logger.js', () => ({
  logger: { info: vi.fn(), warn: mocks.warn, error: mocks.error },
}));
vi.mock('../../src/modules/push/push.config.js', () => ({ isPushConfigured: () => false }));

const DOCTOR_ID = 'doctor-1';
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/fake-device-token-perera-001';
const TARGET = { endpoint: ENDPOINT, keys: { p256dh: 'p256dh-key', auth: 'auth-secret' } };

const payload: EscalationPushPayload = {
  type: 'ESCALATION_ALERT',
  escalationId: '7f1c2a9e-1b2c-4d3e-8f90-1234567890ab',
  escalationRef: 'ESC-202612-0001',
  bedCode: 'LR-03',
  url: '/',
};
const options = { ttlSeconds: 120, topic: '7f1c2a9e1b2c4d3e8f901234567890ab' };

function subscription(id: string): PushSubscription {
  return makeEntity(PushSubscription, { id, userId: DOCTOR_ID, failureCount: 0 });
}

function pushError(statusCode: number) {
  return new webpush.WebPushError('Push service error', statusCode, {}, '', ENDPOINT);
}

let manager: FakeManager;
let send: ReturnType<typeof vi.fn>;
let enabled: boolean;
let service: WebPushService;

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  manager = createFakeManager().onFind(PushSubscription, () => [subscription('sub-1')]);
  send = vi.fn().mockResolvedValue({ statusCode: 201, body: '', headers: {} });
  const subscriptions = { decrypt: vi.fn(() => TARGET) } as unknown as PushSubscriptionService;
  service = new WebPushService(
    asDataSource(createFakeDataSource(manager)),
    subscriptions,
    send as unknown as typeof webpush.sendNotification,
    () => enabled,
  );
});

describe('WebPushService', () => {
  it('is a silent no-op when VAPID keys are not configured', async () => {
    enabled = false;

    const result = await service.sendToUser(DOCTOR_ID, payload, options);

    expect(result).toEqual({ attempted: 0, succeeded: 0, errorCode: null });
    expect(manager.find).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends the payload to every device of the user with high urgency, TTL and topic', async () => {
    manager.onFind(PushSubscription, () => [subscription('sub-1'), subscription('sub-2')]);

    const result = await service.sendToUser(DOCTOR_ID, payload, options);

    expect(manager.find).toHaveBeenCalledWith(PushSubscription, { where: { userId: DOCTOR_ID } });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(TARGET, JSON.stringify(payload), {
      TTL: 120,
      urgency: 'high',
      topic: options.topic,
      timeout: 10_000,
    });
    expect(result).toEqual({ attempted: 2, succeeded: 2, errorCode: null });
  });

  it('records the time of a successful send', async () => {
    await service.sendToUser(DOCTOR_ID, payload, options);

    expect(manager.update).toHaveBeenCalledWith(
      PushSubscription,
      { id: 'sub-1' },
      { lastSuccessAt: expect.any(Date) },
    );
  });

  it.each([404, 410])(
    'removes a subscription the push service reports as gone (%i)',
    async (code) => {
      send.mockRejectedValueOnce(pushError(code));

      const result = await service.sendToUser(DOCTOR_ID, payload, options);

      expect(manager.delete).toHaveBeenCalledWith(PushSubscription, { id: 'sub-1' });
      expect(manager.update).not.toHaveBeenCalled();
      expect(result).toEqual({ attempted: 1, succeeded: 0, errorCode: `HTTP_${code}` });
    },
  );

  it('counts other failures against the subscription and keeps it', async () => {
    send.mockRejectedValueOnce(pushError(500));

    const result = await service.sendToUser(DOCTOR_ID, payload, options);

    expect(manager.delete).not.toHaveBeenCalled();
    const [, criteria, changes] = manager.update.mock.calls[0] as unknown as [
      unknown,
      unknown,
      { failureCount: () => string },
    ];
    expect(criteria).toEqual({ id: 'sub-1' });
    expect(changes.failureCount()).toBe('"failure_count" + 1');
    expect(result.errorCode).toBe('HTTP_500');
  });

  it('never throws, and logs failures without the endpoint', async () => {
    send.mockRejectedValueOnce(new Error(`connect ETIMEDOUT ${ENDPOINT}`));

    const result = await service.sendToUser(DOCTOR_ID, payload, options);

    expect(result).toEqual({ attempted: 1, succeeded: 0, errorCode: 'SEND_FAILED' });
    expect(mocks.warn).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(mocks.warn.mock.calls)).not.toContain('fcm.googleapis.com');
  });

  it('never throws when the subscriptions cannot be loaded', async () => {
    manager.find.mockRejectedValueOnce(new Error('connection terminated'));

    const result = await service.sendToUser(DOCTOR_ID, payload, options);

    expect(result).toEqual({ attempted: 0, succeeded: 0, errorCode: null });
    expect(send).not.toHaveBeenCalled();
  });
});
