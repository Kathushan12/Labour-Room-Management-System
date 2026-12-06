import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AlertStateChange,
  ClinicalEscalationDto,
  EscalationStatus,
  NotificationPriority,
  Permission,
  SocketEvent,
  UserRole,
} from '@lrms/shared';
import {
  Admission,
  AuditLog,
  BedAllocationHistory,
  ClinicalEscalation,
  Notification,
  NotificationDeliveryAttempt,
  PatientStaffAssignment,
  User,
  Ward,
} from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import {
  ALERT_RESEND_INTERVAL_SECONDS,
  EscalationAlertService,
} from '../../src/modules/clinical-care/escalation-alert.service.js';
import {
  asDataSource,
  asEntityManager,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  emitToUser: vi.fn(),
  isUserOnline: vi.fn(),
  resolveOnDutyWardStaff: vi.fn(),
  createNotification: vi.fn(),
  decryptStaffContactNumber: vi.fn(),
  pushEnabled: vi.fn(),
  sendToUser: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/common/logging/logger.js', () => ({
  logger: { info: vi.fn(), error: vi.fn() },
}));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  emitToUser: mocks.emitToUser,
  emitToAdmission: vi.fn(),
  emitToWard: vi.fn(),
  isUserOnline: mocks.isUserOnline,
}));
vi.mock('../../src/modules/realtime/notification-recipient.service.js', () => ({
  notificationRecipientService: { resolveOnDutyWardStaff: mocks.resolveOnDutyWardStaff },
}));
vi.mock('../../src/modules/realtime/notification.service.js', () => ({
  notificationService: { createNotification: mocks.createNotification },
}));
vi.mock('../../src/modules/users/user.dto.js', () => ({
  decryptStaffContactNumber: mocks.decryptStaffContactNumber,
}));
vi.mock('../../src/modules/push/web-push.service.js', () => ({
  webPushService: { isEnabled: mocks.pushEnabled, sendToUser: mocks.sendToUser },
}));

const ESCALATION_ID = 'escalation-1';
const DOCTOR_ID = 'doctor-1';

const recipientDoctor = {
  id: DOCTOR_ID,
  role: UserRole.DOCTOR,
  permissions: [Permission.ALERTS_RECEIVE],
} as unknown as RequestUser;

function escalationRecord(overrides: Partial<ClinicalEscalation> = {}): ClinicalEscalation {
  return makeEntity(ClinicalEscalation, {
    id: ESCALATION_ID,
    admissionId: 'admission-1',
    escalationReferenceId: 'ESC-202612-0001',
    status: EscalationStatus.OPEN,
    assignedRecipientUserId: DOCTOR_ID,
    dispatchedAt: new Date('2026-12-05T04:30:00Z'),
    ...overrides,
  });
}

let tm: FakeManager;
let dataSource: ReturnType<typeof createFakeDataSource>;
let service: EscalationAlertService;
let escalation: ClinicalEscalation | null;

beforeEach(() => {
  vi.clearAllMocks();
  escalation = escalationRecord();
  tm = createFakeManager()
    .onFindOne(ClinicalEscalation, () => escalation)
    .onFindOne(Admission, () => ({ id: 'admission-1', admissionReferenceId: 'LR-2612-0007' }));
  dataSource = createFakeDataSource(tm);
  service = new EscalationAlertService(asDataSource(dataSource));
  mocks.emitToUser.mockReturnValue(true);
  mocks.pushEnabled.mockReturnValue(true);
  mocks.sendToUser.mockResolvedValue({ attempted: 1, succeeded: 1, errorCode: null });
});

describe('Delivery receipt', () => {
  it('records the receipt from the doctor the alert was sent to', async () => {
    const emitState = vi.spyOn(service, 'emitState').mockResolvedValue();
    tm.query.mockResolvedValueOnce([[{ id: ESCALATION_ID }], 1]);

    await service.markDelivered(ESCALATION_ID, recipientDoctor);

    const [sql, params] = tm.query.mock.calls[0];
    expect(sql).toContain('"delivered_at" IS NULL');
    expect(tm.query.mock.calls[1][0]).toContain(`a."delivery_channel" = 'SOCKET_IO'`);
    expect(params).toEqual([ESCALATION_ID, DOCTOR_ID, EscalationStatus.OPEN]);
    expect(tm.savedOf(AuditLog)[0].action).toBe('ALERT_DELIVERED');
    expect(emitState).toHaveBeenCalledWith(ESCALATION_ID, AlertStateChange.DELIVERED);
  });

  it('ignores a repeated receipt without error or a second state broadcast', async () => {
    const emitState = vi.spyOn(service, 'emitState').mockResolvedValue();
    tm.query.mockResolvedValueOnce([[], 0]);

    await service.markDelivered(ESCALATION_ID, recipientDoctor);

    expect(emitState).not.toHaveBeenCalled();
    expect(tm.savedOf(AuditLog)).toHaveLength(0);
  });

  it('refuses a receipt from a doctor the alert was not sent to', async () => {
    tm.query.mockResolvedValueOnce([[], 0]);
    escalation = escalationRecord({ assignedRecipientUserId: 'doctor-2' });

    await expect(service.markDelivered(ESCALATION_ID, recipientDoctor)).rejects.toMatchObject({
      code: 'ALERT_RECEIPT_NOT_RECIPIENT',
    });
  });

  it.each([
    ['a nurse', { ...recipientDoctor, role: UserRole.NURSE_STAFF }],
    ['a doctor without the receive-alerts permission', { ...recipientDoctor, permissions: [] }],
  ])('refuses a receipt from %s', async (_label, actor) => {
    await expect(service.markDelivered(ESCALATION_ID, actor as RequestUser)).rejects.toMatchObject({
      code: 'ALERT_RECEIPT_DENIED',
    });
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('reports an unknown escalation as not found', async () => {
    tm.query.mockResolvedValueOnce([[], 0]);
    escalation = null;

    await expect(service.markDelivered(ESCALATION_ID, recipientDoctor)).rejects.toMatchObject({
      statusCode: 404,
    });
  });
});

describe('Alert timeout', () => {
  it('marks OPEN alerts past the ward timeout as timed out, audits and broadcasts each one', async () => {
    const emitState = vi.spyOn(service, 'emitState').mockResolvedValue();
    tm.query.mockResolvedValueOnce([
      [
        { id: 'e1', escalation_reference_id: 'ESC-202612-0001' },
        { id: 'e2', escalation_reference_id: 'ESC-202612-0002' },
      ],
      2,
    ]);

    const count = await service.sweepTimeouts();

    expect(count).toBe(2);
    expect(tm.query.mock.calls[0][1]).toEqual([EscalationStatus.OPEN, 180]);
    expect(tm.savedOf(AuditLog).map((a) => [a.action, a.entityId, a.userId])).toEqual([
      ['ALERT_TIMED_OUT', 'e1', null],
      ['ALERT_TIMED_OUT', 'e2', null],
    ]);
    expect(emitState.mock.calls).toEqual([
      ['e1', AlertStateChange.TIMED_OUT],
      ['e2', AlertStateChange.TIMED_OUT],
    ]);
  });

  it('uses the ward alert timeout and falls back to 180 seconds', async () => {
    tm.query.mockResolvedValueOnce([[], 0]);

    await service.sweepTimeouts();

    const [sql, params] = tm.query.mock.calls[0];
    expect(sql).toContain('"alert_timeout_seconds"');
    expect(sql).toMatch(/\), \$2\)\) <= now\(\)/);
    expect(params[1]).toBe(180);
  });

  it('only flags the timeout: status and recipient stay as they were', async () => {
    tm.query.mockResolvedValueOnce([[], 0]);

    await service.sweepTimeouts();

    const setClause = tm.query.mock.calls[0][0].split('WHERE')[0];
    expect(setClause).toContain('"timed_out_at" = now()');
    expect(setClause).not.toContain('"status"');
    expect(setClause).not.toContain('assigned_recipient_user_id');
  });

  it('only times out each alert once', async () => {
    tm.query.mockResolvedValueOnce([[], 0]);

    await service.sweepTimeouts();

    expect(tm.query.mock.calls[0][0]).toContain('e."timed_out_at" IS NULL');
  });

  it('does nothing when no alert has timed out', async () => {
    const emitState = vi.spyOn(service, 'emitState').mockResolvedValue();
    tm.query.mockResolvedValueOnce([[], 0]);

    expect(await service.sweepTimeouts()).toBe(0);
    expect(emitState).not.toHaveBeenCalled();
  });

  it('gives the nurse the doctor phone number only for timed-out, unacknowledged alerts', async () => {
    dataSource.getRepository.mockReturnValue({ find: async () => [{ userId: DOCTOR_ID }] });
    mocks.decryptStaffContactNumber.mockReturnValue('0771234567');
    const base = { assignedRecipientUserId: DOCTOR_ID, acknowledgedAt: null, timedOutAt: null };
    const dtos = [
      { ...base, id: 'timed-out', timedOutAt: '2026-12-05T04:32:00Z' },
      { ...base, id: 'acknowledged', timedOutAt: '2026-12-05T04:32:00Z', acknowledgedAt: 'x' },
      { ...base, id: 'waiting' },
    ] as unknown as ClinicalEscalationDto[];

    const result = await service.attachRecipientContact(dtos);

    expect(result.map((d) => [d.id, d.recipientContactNumber])).toEqual([
      ['timed-out', '0771234567'],
      ['acknowledged', undefined],
      ['waiting', undefined],
    ]);
  });
});

describe('Re-sending undelivered alerts', () => {
  it('re-sends due alerts every 15 seconds, only to doctors who are online', async () => {
    const sendAlert = vi.spyOn(service, 'sendAlert').mockResolvedValue(true);
    dataSource.query.mockResolvedValueOnce([
      { id: 'e1', doctorId: 'online-doctor' },
      { id: 'e2', doctorId: 'offline-doctor' },
    ]);
    mocks.isUserOnline.mockImplementation(async (id: string) => id === 'online-doctor');

    const sent = await service.resendDue();

    expect(ALERT_RESEND_INTERVAL_SECONDS).toBe(15);
    expect(dataSource.query.mock.calls[0][1]).toEqual([
      EscalationStatus.OPEN,
      'ClinicalEscalation',
      15,
    ]);
    expect(sendAlert.mock.calls).toEqual([['e1']]);
    expect(sent).toBe(1);
  });

  it('only picks alerts that are still OPEN and not yet delivered', async () => {
    dataSource.query.mockResolvedValueOnce([]);

    await service.resendDue();

    expect(dataSource.query.mock.calls[0][0]).toContain('e."delivered_at" IS NULL');
  });

  it('re-sends every open alert to a doctor when their app reconnects', async () => {
    const sendAlert = vi.spyOn(service, 'sendAlert').mockResolvedValue(true);
    dataSource.getRepository.mockReturnValue({ find: async () => [{ id: 'e1' }, { id: 'e2' }] });

    await service.resendForDoctor(DOCTOR_ID);

    expect(sendAlert.mock.calls).toEqual([['e1'], ['e2']]);
  });

  it('logs another delivery attempt and pushes alert:new to the recipient', async () => {
    tm.onFindOne(Notification, () => ({ id: 'notification-1' }));

    const sent = await service.sendAlert(ESCALATION_ID);

    expect(sent).toBe(true);
    expect(tm.savedOf(NotificationDeliveryAttempt)[0]).toMatchObject({
      notificationId: 'notification-1',
      recipientUserId: DOCTOR_ID,
      status: 'DISPATCHED',
    });
    expect(mocks.emitToUser).toHaveBeenCalledWith(
      DOCTOR_ID,
      SocketEvent.ALERT_NEW,
      expect.objectContaining({
        escalationId: ESCALATION_ID,
        admissionReferenceId: 'LR-2612-0007',
      }),
    );
  });

  it('creates the emergency notification if the alert has none yet', async () => {
    await service.sendAlert(ESCALATION_ID);

    expect(mocks.createNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientUserId: DOCTOR_ID,
        priority: NotificationPriority.EMERGENCY,
        resourceId: ESCALATION_ID,
      }),
      tm,
    );
  });

  it.each([
    ['acknowledged', { status: EscalationStatus.ACKNOWLEDGED }],
    ['without a recipient', { assignedRecipientUserId: null }],
  ])('does not re-send an alert that is %s', async (_label, overrides) => {
    escalation = escalationRecord(overrides);

    expect(await service.sendAlert(ESCALATION_ID)).toBe(false);
    expect(mocks.emitToUser).not.toHaveBeenCalled();
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('does not push the alert to a doctor who is no longer its recipient', async () => {
    const sent = await service.emitAlertNew(ESCALATION_ID, 'doctor-2', asEntityManager(tm));

    expect(sent).toBe(false);
    expect(mocks.emitToUser).not.toHaveBeenCalled();
  });
});

describe('Choosing the alert recipient', () => {
  const admission = { id: 'admission-1', wardId: 'ward-1' } as Admission;

  function staff(id: string, role: UserRole, isActive = true) {
    return makeEntity(User, { id, isActive, role: { name: role } as User['role'] });
  }

  it('sends the alert to the attending doctor', async () => {
    tm.onFindOne(PatientStaffAssignment, () => ({
      staffId: DOCTOR_ID,
      staff: staff(DOCTOR_ID, UserRole.DOCTOR),
    }));

    expect(await service.resolveRecipient(asEntityManager(tm), admission)).toBe(DOCTOR_ID);
    expect(mocks.resolveOnDutyWardStaff).not.toHaveBeenCalled();
  });

  it('falls back to an on-duty ward doctor when the attending doctor is inactive', async () => {
    tm.onFindOne(PatientStaffAssignment, () => ({
      staffId: DOCTOR_ID,
      staff: staff(DOCTOR_ID, UserRole.DOCTOR, false),
    }));
    mocks.resolveOnDutyWardStaff.mockResolvedValue(['nurse-1', 'doctor-3']);
    tm.onFind(User, () => [
      staff('nurse-1', UserRole.NURSE_STAFF),
      staff('doctor-3', UserRole.DOCTOR),
    ]);

    expect(await service.resolveRecipient(asEntityManager(tm), admission)).toBe('doctor-3');
  });

  it('returns no recipient when no doctor is attending or on duty', async () => {
    mocks.resolveOnDutyWardStaff.mockResolvedValue([]);

    expect(await service.resolveRecipient(asEntityManager(tm), admission)).toBeNull();
  });
});

describe('Waking locked phones with Web Push', () => {
  const ESCALATION_UUID = '7f1c2a9e-1b2c-4d3e-8f90-1234567890ab';
  const NOW = new Date('2026-12-05T04:31:00Z');

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    escalation = escalationRecord({
      id: ESCALATION_UUID,
      category: 'MATERNAL_DETERIORATION' as ClinicalEscalation['category'],
      clinicalReason: 'BP 168/112 with severe headache',
      dispatchedAt: new Date(NOW.getTime() - 20_000),
    });
    tm.onFindOne(Admission, () => ({
      id: 'admission-1',
      wardId: 'ward-1',
      admissionReferenceId: 'LR-2612-0005',
    }))
      .onFindOne(BedAllocationHistory, () => ({ bed: { bedNumber: 'LR-03' } }))
      .onFindOne(Ward, () => ({ id: 'ward-1', alertTimeoutSeconds: 180 }))
      .onFindOne(Notification, () => ({ id: 'notification-1' }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('pushes to an offline doctor on resend and records a WEB_PUSH attempt', async () => {
    dataSource.query.mockResolvedValueOnce([{ id: ESCALATION_UUID, doctorId: DOCTOR_ID }]);
    mocks.isUserOnline.mockResolvedValue(false);
    const sendAlert = vi.spyOn(service, 'sendAlert');
    const pushAlert = vi.spyOn(service, 'pushAlert');

    await service.resendDue();
    await pushAlert.mock.results[0].value;

    expect(sendAlert).not.toHaveBeenCalled();
    expect(mocks.sendToUser).toHaveBeenCalledTimes(1);
    expect(mocks.sendToUser).toHaveBeenCalledWith(DOCTOR_ID, expect.any(Object), {
      ttlSeconds: 160,
      topic: '7f1c2a9e1b2c4d3e8f901234567890ab',
    });
    expect(tm.savedOf(NotificationDeliveryAttempt)[0]).toMatchObject({
      notificationId: 'notification-1',
      recipientUserId: DOCTOR_ID,
      deliveryChannel: 'WEB_PUSH',
      status: 'SENT',
      deliveredAt: null,
    });
  });

  it('gives an online doctor the socket alert only, with no duplicate push', async () => {
    dataSource.query.mockResolvedValueOnce([{ id: ESCALATION_UUID, doctorId: DOCTOR_ID }]);
    mocks.isUserOnline.mockResolvedValue(true);
    const sendAlert = vi.spyOn(service, 'sendAlert').mockResolvedValue(true);
    const pushAlert = vi.spyOn(service, 'pushAlert');

    await service.resendDue();

    expect(sendAlert).toHaveBeenCalledWith(ESCALATION_UUID);
    expect(pushAlert).not.toHaveBeenCalled();
    expect(mocks.sendToUser).not.toHaveBeenCalled();
  });

  it('keeps the socket resend clock on socket attempts only', async () => {
    dataSource.query.mockResolvedValueOnce([]);

    await service.resendDue();

    expect(dataSource.query.mock.calls[0][0]).toContain(`a."delivery_channel" = 'SOCKET_IO'`);
  });

  it('sends identifiers only: no patient name, reason, category or risk flags', async () => {
    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);

    const payload = mocks.sendToUser.mock.calls[0][1];
    expect(payload).toEqual({
      type: 'ESCALATION_ALERT',
      escalationId: ESCALATION_UUID,
      escalationRef: 'ESC-202612-0001',
      bedCode: 'LR-03',
      url: '/',
    });
    const json = JSON.stringify(payload);
    expect(json).not.toContain('168/112');
    expect(json).not.toContain('MATERNAL_DETERIORATION');
    expect(json).not.toContain('LR-2612-0005');
  });

  it('wakes the phone at most once per resend interval', async () => {
    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);
    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);
    expect(mocks.sendToUser).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW.getTime() + 15_000);
    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);
    expect(mocks.sendToUser).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['acknowledged', { status: EscalationStatus.ACKNOWLEDGED, acknowledgedAt: NOW }],
    ['resolved', { status: EscalationStatus.RESOLVED }],
    ['cancelled', { status: EscalationStatus.CANCELLED }],
    ['timed out', { timedOutAt: NOW }],
    ['already shown on the doctor app', { deliveredAt: NOW }],
    ['reassigned to another doctor', { assignedRecipientUserId: 'doctor-2' }],
  ])('does not push an alert that is %s', async (_label, overrides) => {
    escalation = Object.assign(escalation!, overrides);

    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);

    expect(mocks.sendToUser).not.toHaveBeenCalled();
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('is a silent no-op when push is disabled', async () => {
    mocks.pushEnabled.mockReturnValue(false);

    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);

    expect(tm.findOne).not.toHaveBeenCalled();
    expect(mocks.sendToUser).not.toHaveBeenCalled();
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('records nothing when the doctor has no registered device', async () => {
    mocks.sendToUser.mockResolvedValue({ attempted: 0, succeeded: 0, errorCode: null });

    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);

    expect(tm.save).not.toHaveBeenCalled();
  });

  it('records a failed push without marking anything delivered', async () => {
    mocks.sendToUser.mockResolvedValue({ attempted: 1, succeeded: 0, errorCode: 'HTTP_500' });

    await service.pushAlert(ESCALATION_UUID, DOCTOR_ID);

    expect(tm.savedOf(NotificationDeliveryAttempt)[0]).toMatchObject({
      deliveryChannel: 'WEB_PUSH',
      status: 'FAILED',
      errorCode: 'HTTP_500',
      deliveredAt: null,
    });
    expect(tm.savedOf(ClinicalEscalation)).toHaveLength(0);
    expect(tm.query).not.toHaveBeenCalled();
  });

  it('never rejects when the push fails', async () => {
    mocks.sendToUser.mockRejectedValue(new Error('push service down'));

    await expect(service.pushAlert(ESCALATION_UUID, DOCTOR_ID)).resolves.toBeUndefined();
  });

  it('does not let a stuck push hold up the socket resend or the timeout sweep', async () => {
    mocks.sendToUser.mockReturnValue(new Promise(() => {}));
    dataSource.query.mockResolvedValueOnce([
      { id: ESCALATION_UUID, doctorId: 'offline-doctor' },
      { id: 'e2', doctorId: 'online-doctor' },
    ]);
    escalation = Object.assign(escalation!, { assignedRecipientUserId: 'offline-doctor' });
    mocks.isUserOnline.mockImplementation(async (id: string) => id === 'online-doctor');
    const sendAlert = vi.spyOn(service, 'sendAlert').mockResolvedValue(true);
    const sweep = vi.spyOn(service, 'sweepTimeouts').mockResolvedValue(0);

    await expect(service.resendDue()).resolves.toBe(1);
    expect(sendAlert).toHaveBeenCalledWith('e2');

    dataSource.query.mockResolvedValueOnce([]);
    await (service as unknown as { tick(): Promise<void> }).tick();
    expect(sweep).toHaveBeenCalledTimes(1);
  });
});
