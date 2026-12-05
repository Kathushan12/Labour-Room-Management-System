import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import {
  NotificationPriority,
  NotificationProcessingStatus,
  NotificationType,
  SocketEvent,
} from '@lrms/shared';
import { NotificationDispatcherService } from '../../src/modules/realtime/notification-dispatcher.service.js';

const mocks = vi.hoisted(() => ({
  resolveRecipients: vi.fn(),
  createNotification: vi.fn(),
  emitToUser: vi.fn(),
  emitAlertNew: vi.fn(),
  pushAlert: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/common/logging/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock('../../src/modules/realtime/notification-recipient.service.js', () => ({
  notificationRecipientService: { resolveRecipients: mocks.resolveRecipients },
}));
vi.mock('../../src/modules/realtime/notification.service.js', () => ({
  notificationService: { createNotification: mocks.createNotification },
}));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  emitToUser: mocks.emitToUser,
  emitToAdmission: vi.fn(),
}));
vi.mock('../../src/modules/clinical-care/escalation-alert.service.js', () => ({
  escalationAlertService: { emitAlertNew: mocks.emitAlertNew, pushAlert: mocks.pushAlert },
}));

const ESCALATION_ID = 'escalation-1';
const DOCTOR_ID = 'doctor-1';

function outboxEvent(eventType: NotificationType) {
  return {
    id: 'outbox-1',
    eventType,
    eventPayload: {
      priority: NotificationPriority.EMERGENCY,
      assignedRecipientUserId: DOCTOR_ID,
      wardId: 'ward-1',
    },
    aggregateType: 'ClinicalEscalation',
    aggregateId: ESCALATION_ID,
    admissionId: 'admission-1',
    processingStatus: NotificationProcessingStatus.PENDING,
    attemptCount: 0,
    createdAt: new Date('2026-12-05T04:30:00Z'),
  };
}

function createDispatcher(events: unknown[]) {
  const builder = {
    setLock: () => builder,
    setOnLocked: () => builder,
    where: () => builder,
    andWhere: () => builder,
    orderBy: () => builder,
    take: () => builder,
    getMany: async () => events,
  };
  const queryRunner = {
    connect: vi.fn(),
    startTransaction: vi.fn(),
    commitTransaction: vi.fn(),
    rollbackTransaction: vi.fn(),
    release: vi.fn(),
    manager: { createQueryBuilder: () => builder, save: vi.fn() },
  };
  const dataSource = { isInitialized: true, createQueryRunner: () => queryRunner };
  return new NotificationDispatcherService(dataSource as unknown as DataSource);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveRecipients.mockResolvedValue([DOCTOR_ID, 'nurse-1', 'doctor-2']);
  mocks.createNotification.mockImplementation(async (input: { recipientUserId: string }) => ({
    id: `notification-${input.recipientUserId}`,
    createdAt: new Date('2026-12-05T04:30:00Z'),
  }));
  mocks.emitAlertNew.mockResolvedValue(true);
  mocks.pushAlert.mockResolvedValue(undefined);
});

describe('Dispatching escalation alerts', () => {
  it('pushes once, to the assigned doctor only, after the socket alert', async () => {
    const dispatcher = createDispatcher([
      outboxEvent(NotificationType.CLINICAL_ESCALATION_CREATED),
    ]);

    await dispatcher.dispatchNow();

    expect(mocks.emitAlertNew.mock.calls).toEqual([[ESCALATION_ID, DOCTOR_ID]]);
    expect(mocks.pushAlert.mock.calls).toEqual([[ESCALATION_ID, DOCTOR_ID]]);
    expect(mocks.emitAlertNew.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.pushAlert.mock.invocationCallOrder[0],
    );
  });

  it('still pushes when the socket alert fails', async () => {
    mocks.emitAlertNew.mockRejectedValue(new Error('socket server down'));
    const dispatcher = createDispatcher([
      outboxEvent(NotificationType.CLINICAL_ESCALATION_CREATED),
    ]);

    await dispatcher.dispatchNow();

    expect(mocks.pushAlert).toHaveBeenCalledWith(ESCALATION_ID, DOCTOR_ID);
  });

  it('does not wait for a slow push before finishing the dispatch pass', async () => {
    mocks.pushAlert.mockReturnValue(new Promise(() => {}));
    const dispatcher = createDispatcher([
      outboxEvent(NotificationType.CLINICAL_ESCALATION_CREATED),
    ]);

    await expect(dispatcher.dispatchNow()).resolves.toBe(1);
  });

  it('does not push for other notification types', async () => {
    const dispatcher = createDispatcher([outboxEvent(NotificationType.CARE_PLAN_APPROVED)]);

    await dispatcher.dispatchNow();

    expect(mocks.pushAlert).not.toHaveBeenCalled();
    expect(mocks.emitToUser).toHaveBeenCalledWith(
      DOCTOR_ID,
      SocketEvent.ALERT_EMERGENCY,
      expect.any(Object),
    );
  });
});
