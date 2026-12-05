import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  ClinicalEscalation,
  Notification,
  NotificationDeliveryAttempt,
  PatientStaffAssignment,
  User,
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
});

describe('Delivery receipt', () => {
  it('records the receipt from the doctor the alert was sent to', async () => {
    const emitState = vi.spyOn(service, 'emitState').mockResolvedValue();
    tm.query.mockResolvedValueOnce([[{ id: ESCALATION_ID }], 1]);

    await service.markDelivered(ESCALATION_ID, recipientDoctor);

    const [sql, params] = tm.query.mock.calls[0];
    expect(sql).toContain('"delivered_at" IS NULL');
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
    expect(tm.query.mock.calls[0][1]).toEqual([EscalationStatus.OPEN]);
    expect(tm.savedOf(AuditLog).map((a) => [a.action, a.entityId, a.userId])).toEqual([
      ['ALERT_TIMED_OUT', 'e1', null],
      ['ALERT_TIMED_OUT', 'e2', null],
    ]);
    expect(emitState.mock.calls).toEqual([
      ['e1', AlertStateChange.TIMED_OUT],
      ['e2', AlertStateChange.TIMED_OUT],
    ]);
  });

  it('uses the ward alert timeout and falls back to 120 seconds', async () => {
    tm.query.mockResolvedValueOnce([[], 0]);

    await service.sweepTimeouts();

    const sql = tm.query.mock.calls[0][0];
    expect(sql).toContain('"alert_timeout_seconds"');
    expect(sql).toMatch(/\), 120\)\) <= now\(\)/);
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
