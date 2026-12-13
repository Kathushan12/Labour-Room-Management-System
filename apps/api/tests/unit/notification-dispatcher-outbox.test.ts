import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
  emitToAdmission: vi.fn(),
  emitAlertNew: vi.fn(),
  pushAlert: vi.fn(),
  logError: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/common/logging/logger.js', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: mocks.logError },
}));
vi.mock('../../src/modules/realtime/notification-recipient.service.js', () => ({
  notificationRecipientService: { resolveRecipients: mocks.resolveRecipients },
}));
vi.mock('../../src/modules/realtime/notification.service.js', () => ({
  notificationService: { createNotification: mocks.createNotification },
}));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  emitToUser: mocks.emitToUser,
  emitToAdmission: mocks.emitToAdmission,
}));
vi.mock('../../src/modules/clinical-care/escalation-alert.service.js', () => ({
  escalationAlertService: { emitAlertNew: mocks.emitAlertNew, pushAlert: mocks.pushAlert },
}));

type Payload = Record<string, unknown>;

function event(eventType: NotificationType, payload: Payload = {}, extra: Payload = {}) {
  return {
    id: 'outbox-1',
    eventType,
    eventPayload: payload,
    aggregateType: null as string | null,
    aggregateId: null as string | null,
    admissionId: null as string | null,
    processingStatus: NotificationProcessingStatus.PENDING,
    attemptCount: 0,
    nextAttemptAt: null as Date | null,
    lastErrorMessage: null as string | null,
    processedAt: null as Date | null,
    createdAt: new Date('2026-12-05T04:30:00Z'),
    ...extra,
  };
}

function setup(events: unknown[] | (() => Promise<unknown[]>), initialized = true) {
  const getMany = typeof events === 'function' ? events : async () => events;
  const builder = {
    setLock: () => builder,
    setOnLocked: () => builder,
    where: () => builder,
    andWhere: () => builder,
    orderBy: () => builder,
    take: () => builder,
    getMany,
  };
  const queryRunner = {
    connect: vi.fn(),
    startTransaction: vi.fn(),
    commitTransaction: vi.fn(),
    rollbackTransaction: vi.fn(),
    release: vi.fn(),
    manager: { createQueryBuilder: () => builder, save: vi.fn() },
  };
  const dataSource = { isInitialized: initialized, createQueryRunner: vi.fn(() => queryRunner) };
  const dispatcher = new NotificationDispatcherService(dataSource as unknown as DataSource);
  return { dispatcher, queryRunner, dataSource };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolveRecipients.mockResolvedValue(['user-1']);
  mocks.createNotification.mockImplementation(async (input: Payload) => ({
    id: `notification-${String(input.recipientUserId)}`,
    ...input,
    createdAt: new Date('2026-12-05T04:30:00Z'),
  }));
  mocks.emitAlertNew.mockResolvedValue(true);
  mocks.pushAlert.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Outbox dispatcher polling', () => {
  it('does nothing while the database is not ready', async () => {
    const { dispatcher, dataSource } = setup([], false);

    await expect(dispatcher.dispatchNow()).resolves.toBe(0);
    expect(dataSource.createQueryRunner).not.toHaveBeenCalled();
  });

  it('commits and returns 0 when nothing is pending', async () => {
    const { dispatcher, queryRunner } = setup([]);

    await expect(dispatcher.dispatchNow()).resolves.toBe(0);
    expect(queryRunner.commitTransaction).toHaveBeenCalledTimes(1);
    expect(queryRunner.release).toHaveBeenCalledTimes(1);
  });

  it('starts one timer only and stops it cleanly', async () => {
    vi.useFakeTimers();
    const { dispatcher, dataSource } = setup([]);

    dispatcher.start(500);
    dispatcher.start(500);
    await vi.advanceTimersByTimeAsync(1000);
    expect(dataSource.createQueryRunner).toHaveBeenCalledTimes(2);

    dispatcher.stop();
    dispatcher.stop();
    await vi.advanceTimersByTimeAsync(2000);
    expect(dataSource.createQueryRunner).toHaveBeenCalledTimes(2);
  });

  it('logs a failed poll without stopping the timer', async () => {
    vi.useFakeTimers();
    const { dispatcher } = setup([]);
    vi.spyOn(dispatcher, 'dispatchNow').mockRejectedValue(new Error('poll failed'));

    dispatcher.start(100);
    await vi.advanceTimersByTimeAsync(100);
    dispatcher.stop();

    expect(mocks.logError).toHaveBeenCalledWith(
      expect.objectContaining({ service: 'outbox-dispatcher' }),
      'Error in outbox dispatcher poll',
    );
  });

  it('runs a second pass only after the one in flight has finished', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    const { dispatcher } = setup(async () => {
      calls += 1;
      if (calls === 1) await gate;
      return [];
    });

    const first = dispatcher.dispatchNow();
    const second = dispatcher.dispatchNow();
    await vi.waitFor(() => expect(calls).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(calls).toBe(1);

    release();
    await Promise.all([first, second]);
    expect(calls).toBe(2);
  });
});

describe('Outbox event delivery', () => {
  it('sends emergency alerts to each recipient and to the admission room', async () => {
    const outbox = event(
      NotificationType.EMERGENCY_RESPONSE_INITIATED,
      {
        priority: NotificationPriority.EMERGENCY,
        category: 'PPH',
        expiresAt: '2026-12-05T05:00:00Z',
      },
      { admissionId: 'admission-1' },
    );
    const { dispatcher, queryRunner } = setup([outbox]);

    await expect(dispatcher.dispatchNow()).resolves.toBe(1);

    expect(mocks.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'EMERGENCY: PPH',
        safeMessage: 'Clinical alert event',
        resourceType: 'Admission',
        resourceId: 'admission-1',
        expiresAt: new Date('2026-12-05T05:00:00Z'),
      }),
      queryRunner.manager,
    );
    expect(mocks.emitToUser).toHaveBeenCalledWith(
      'user-1',
      SocketEvent.ALERT_EMERGENCY,
      expect.objectContaining({ title: 'EMERGENCY: PPH' }),
    );
    expect(mocks.emitToAdmission).toHaveBeenCalledWith(
      'admission-1',
      SocketEvent.NOTIFICATION_NEW,
      expect.objectContaining({ id: 'outbox-1', resourceId: 'admission-1' }),
    );
    expect(outbox.processingStatus).toBe(NotificationProcessingStatus.PROCESSED);
    expect(outbox.processedAt).toBeInstanceOf(Date);
  });

  it('sends urgent events as escalation banners', async () => {
    const { dispatcher } = setup([
      event(NotificationType.CARE_PLAN_REVIEW_OVERDUE, {
        priority: NotificationPriority.URGENT,
        safeMessage: 'Review is late',
      }),
    ]);

    await dispatcher.dispatchNow();

    expect(mocks.emitToUser).toHaveBeenCalledWith(
      'user-1',
      SocketEvent.ALERT_ESCALATION,
      expect.objectContaining({ safeMessage: 'Review is late' }),
    );
  });

  it('sends routine events as a plain notification only', async () => {
    const { dispatcher } = setup([event(NotificationType.DELIVERY_RECORDED, {})]);

    await dispatcher.dispatchNow();

    expect(mocks.emitToUser).toHaveBeenCalledTimes(1);
    expect(mocks.emitToUser).toHaveBeenCalledWith(
      'user-1',
      SocketEvent.NOTIFICATION_NEW,
      expect.objectContaining({ priority: NotificationPriority.ROUTINE }),
    );
    expect(mocks.emitToAdmission).not.toHaveBeenCalled();
  });

  it('passes the explicit recipient and initiator to recipient resolution', async () => {
    const { dispatcher } = setup([
      event(NotificationType.PATIENT_RESPONSIBILITY_ASSIGNED, {
        recipientUserId: 'doctor-9',
        initiatedByUserId: 'nurse-2',
        wardId: 'ward-18',
      }),
    ]);

    await dispatcher.dispatchNow();

    expect(mocks.resolveRecipients).toHaveBeenCalledWith(
      expect.objectContaining({
        explicitRecipientUserId: 'doctor-9',
        initiatorUserId: 'nurse-2',
        wardId: 'ward-18',
      }),
    );
  });

  it('does not queue a doctor alert for an escalation without an aggregate id', async () => {
    const { dispatcher } = setup([
      event(NotificationType.CLINICAL_ESCALATION_ASSIGNED, { assignedRecipientUserId: 'user-1' }),
    ]);

    await dispatcher.dispatchNow();

    expect(mocks.emitAlertNew).not.toHaveBeenCalled();
    expect(mocks.pushAlert).not.toHaveBeenCalled();
  });
});

describe('Outbox retries', () => {
  it('backs off exponentially after a failed event', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T04:30:00Z'));
    mocks.resolveRecipients.mockRejectedValue(new Error('recipient lookup failed'));
    const outbox = event(NotificationType.DELIVERY_RECORDED, {}, { attemptCount: 2 });
    const { dispatcher, queryRunner } = setup([outbox]);

    await expect(dispatcher.dispatchNow()).resolves.toBe(0);

    expect(outbox.attemptCount).toBe(3);
    expect(outbox.nextAttemptAt).toEqual(new Date(Date.now() + 8000));
    expect(outbox.lastErrorMessage).toBe('recipient lookup failed');
    expect(outbox.processingStatus).toBe(NotificationProcessingStatus.PENDING);
    expect(queryRunner.manager.save).toHaveBeenCalledTimes(1);
    expect(queryRunner.commitTransaction).toHaveBeenCalled();
  });

  it('moves an event to the dead letter queue after the fifth failure', async () => {
    mocks.resolveRecipients.mockRejectedValue('plain failure');
    const outbox = event(NotificationType.DELIVERY_RECORDED, {}, { attemptCount: 4 });
    const { dispatcher } = setup([outbox]);

    await dispatcher.dispatchNow();

    expect(outbox.processingStatus).toBe(NotificationProcessingStatus.DEAD_LETTER);
    expect(outbox.lastErrorMessage).toBe('plain failure');
  });

  it('rolls back and drops queued doctor alerts when the batch fails', async () => {
    const outbox = event(
      NotificationType.CLINICAL_ESCALATION_CREATED,
      { assignedRecipientUserId: 'user-1' },
      { aggregateId: 'escalation-1' },
    );
    const { dispatcher, queryRunner } = setup([outbox]);
    queryRunner.commitTransaction.mockRejectedValueOnce(new Error('commit failed'));

    await dispatcher.dispatchNow();

    expect(queryRunner.rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(queryRunner.release).toHaveBeenCalledTimes(1);
    expect(mocks.emitAlertNew).not.toHaveBeenCalled();
    expect(mocks.pushAlert).not.toHaveBeenCalled();
  });
});

describe('Notification titles', () => {
  const payload = {
    category: 'Fetal distress',
    priority: NotificationPriority.URGENT,
    referenceId: 'REF-1',
    decision: 'Proceed to theatre',
    deliveryReferenceId: 'DEL-1',
    newbornReferenceId: 'NB-1',
    totalScore: 8,
    assessmentMinute: 5,
    clinicalReviewStatus: 'STABLE',
    admissionId: 'ADM-1',
  };

  it.each([
    [NotificationType.EMERGENCY_RESPONSE_INITIATED, 'EMERGENCY: Fetal distress'],
    [NotificationType.EMERGENCY_RESPONSE_ACKNOWLEDGED, 'Emergency Response Acknowledged (REF-1)'],
    [NotificationType.EMERGENCY_RESPONSE_RESOLVED, 'Emergency Resolved (REF-1)'],
    [NotificationType.CLINICAL_ESCALATION_ACKNOWLEDGED, 'Escalation Acknowledged (REF-1)'],
    [NotificationType.CLINICAL_ESCALATION_ESCALATED, 'Escalation Advanced to Senior Tier (REF-1)'],
    [NotificationType.CLINICAL_ESCALATION_RESOLVED, 'Escalation Resolved (REF-1)'],
    [NotificationType.SURGICAL_REVIEW_REQUESTED, 'Surgical Review Requested (REF-1)'],
    [NotificationType.SURGICAL_DECISION_RECORDED, 'Surgical Decision: Proceed to theatre'],
    [NotificationType.THEATRE_READINESS_UPDATED, 'Theatre Readiness Updated (REF-1)'],
    [NotificationType.CARE_PLAN_APPROVAL_REQUIRED, 'Care Plan Requires Medical Approval (REF-1)'],
    [NotificationType.CARE_PLAN_APPROVED, 'Care Plan Approved (REF-1)'],
    [NotificationType.CARE_PLAN_REVIEW_DUE, 'Care Plan Review Due (REF-1)'],
    [NotificationType.CARE_PLAN_REVIEW_OVERDUE, 'OVERDUE: Care Plan Review (REF-1)'],
    [NotificationType.PATIENT_RESPONSIBILITY_ASSIGNED, 'Patient Clinical Responsibility Assigned'],
    [NotificationType.DELIVERY_RECORDED, 'Delivery Event Recorded (DEL-1)'],
    [NotificationType.DELIVERY_FINALIZED, 'Delivery Finalized (DEL-1)'],
    [NotificationType.NEWBORN_REGISTERED, 'Newborn Registered (NB-1)'],
    [NotificationType.BIRTH_REGISTERED, 'Birth Registered (NB-1)'],
    [NotificationType.APGAR_RECORDED, 'Apgar Recorded: Score 8 at 5'],
    [NotificationType.POSTPARTUM_REVIEW_COMPLETED, 'Postpartum Review Completed (STABLE)'],
    [NotificationType.MATERNAL_DISCHARGE_AUTHORIZED, 'Maternal Discharge Authorized (ADM-1)'],
    [NotificationType.NEWBORN_DISCHARGE_AUTHORIZED, 'Newborn Discharge Authorized (NB-1)'],
  ])('titles %s events', async (type, title) => {
    const { dispatcher } = setup([event(type, payload)]);

    await dispatcher.dispatchNow();

    expect(mocks.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({ title }),
      expect.anything(),
    );
  });

  it('falls back to safe defaults when the payload is empty', async () => {
    const { dispatcher } = setup([
      event(NotificationType.EMERGENCY_RESPONSE_INITIATED),
      event('UNKNOWN_EVENT' as NotificationType),
      event(NotificationType.CLINICAL_ESCALATION_CREATED),
    ]);

    await dispatcher.dispatchNow();

    const titles = mocks.createNotification.mock.calls.map(([input]) => input.title);
    expect(titles).toEqual([
      'EMERGENCY: Acute Obstetric Emergency',
      'Clinical Notification',
      'Clinical Escalation:  ()',
    ]);
  });
});
