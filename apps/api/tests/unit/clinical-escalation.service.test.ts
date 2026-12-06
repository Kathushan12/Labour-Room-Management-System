import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionStatus,
  AlertReceiptState,
  AlertStateChange,
  CarePlanState,
  EscalationCategory,
  EscalationPriority,
  EscalationReason,
  EscalationStatus,
  NotificationType,
  UserRole,
} from '@lrms/shared';
import {
  Admission,
  Bed,
  BedAllocationHistory,
  CarePlanTransition,
  ClinicalEscalation,
  ClinicalEscalationHistory,
  User,
} from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { ClinicalEscalationService } from '../../src/modules/clinical-care/clinical-escalation.service.js';
import {
  asDataSource,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  resolveRecipient: vi.fn(),
  emitState: vi.fn(),
  assertCanAccessAdmission: vi.fn(),
  recordEvent: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/modules/clinical-care/escalation-alert.service.js', () => ({
  escalationAlertService: {
    resolveRecipient: mocks.resolveRecipient,
    emitState: mocks.emitState,
    attachRecipientContact: async <T>(dtos: T[]) => dtos,
  },
}));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  patientAuthorizationService: { assertCanAccessAdmission: mocks.assertCanAccessAdmission },
  applyAdmissionVisibilityScope: vi.fn(),
}));
vi.mock('../../src/modules/realtime/outbox.service.js', () => ({
  outboxService: { recordEvent: mocks.recordEvent },
}));
vi.mock('../../src/modules/realtime/notification-dispatcher.service.js', () => ({
  notificationDispatcherService: { dispatchNow: () => Promise.resolve() },
}));

const ADMISSION_ID = 'admission-1';
const ESCALATION_ID = 'escalation-1';
const DOCTOR_ID = 'doctor-1';

const nurse = {
  id: 'nurse-1',
  role: UserRole.NURSE_STAFF,
  permissions: [],
} as unknown as RequestUser;
const doctor = { id: DOCTOR_ID, role: UserRole.DOCTOR, permissions: [] } as unknown as RequestUser;
const otherDoctor = { ...doctor, id: 'doctor-2' } as RequestUser;

function escalationRecord(overrides: Partial<ClinicalEscalation> = {}): ClinicalEscalation {
  const created = new Date('2026-12-05T04:30:00Z');
  return makeEntity(ClinicalEscalation, {
    id: ESCALATION_ID,
    admissionId: ADMISSION_ID,
    escalationReferenceId: 'ESC-202612-0001',
    category: EscalationCategory.FETAL,
    priority: EscalationPriority.EMERGENCY,
    status: EscalationStatus.OPEN,
    clinicalReason: 'Fetal distress',
    initiatedByUserId: nurse.id,
    assignedRecipientUserId: DOCTOR_ID,
    carePlanTransitionId: 'transition-1',
    dispatchedAt: created,
    deliveredAt: null,
    acknowledgedAt: null,
    timedOutAt: null,
    reversedAt: null,
    assessmentAt: null,
    createdAt: created,
    updatedAt: created,
    ...overrides,
  });
}

function admissionRecord(overrides: Partial<Admission> = {}): Admission {
  return makeEntity(Admission, {
    id: ADMISSION_ID,
    admissionReferenceId: 'LR-2612-0007',
    wardId: 'ward-1',
    status: AdmissionStatus.ADMITTED,
    currentCarePlan: CarePlanState.NORMAL_DELIVERY,
    ...overrides,
  });
}

let tm: FakeManager;
let dataSource: ReturnType<typeof createFakeDataSource>;
let service: ClinicalEscalationService;
let current: {
  escalation: ClinicalEscalation | null;
  admission: Admission | null;
  sequenceValue: number;
};

/** A freshly saved escalation gets its timestamps from database defaults. */
function withDatabaseDefaults(saved: ClinicalEscalation): ClinicalEscalation {
  const now = new Date();
  return Object.assign(saved, {
    dispatchedAt: saved.dispatchedAt ?? now,
    createdAt: saved.createdAt ?? now,
    updatedAt: saved.updatedAt ?? now,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  current = { escalation: escalationRecord(), admission: admissionRecord(), sequenceValue: 1 };

  tm = createFakeManager()
    .onFindOne(ClinicalEscalation, () => {
      const saved = tm.savedOf(ClinicalEscalation).at(-1);
      return saved ? withDatabaseDefaults(saved) : current.escalation;
    })
    .onFindOne(Admission, () => current.admission)
    .onFindOne(CarePlanTransition, () =>
      makeEntity(CarePlanTransition, {
        id: 'transition-1',
        previousState: CarePlanState.NORMAL_DELIVERY,
        newState: CarePlanState.EMERGENCY_CESAREAN,
      }),
    );
  tm.query.mockImplementation(async (sql: string) =>
    sql.includes('nextval') ? [{ seq_val: String(current.sequenceValue) }] : [],
  );
  dataSource = createFakeDataSource(tm);
  service = new ClinicalEscalationService(asDataSource(dataSource));
  mocks.resolveRecipient.mockResolvedValue(DOCTOR_ID);
});

afterEach(() => {
  vi.useRealTimers();
});

const ALL_STATUSES = Object.values(EscalationStatus);

describe('Escalation state order', () => {
  it.each([
    [EscalationStatus.OPEN, EscalationStatus.UNDER_REVIEW],
    [EscalationStatus.OPEN, EscalationStatus.ACTION_IN_PROGRESS],
    [EscalationStatus.OPEN, EscalationStatus.ESCALATED],
    [EscalationStatus.OPEN, EscalationStatus.RESOLVED],
    [EscalationStatus.OPEN, EscalationStatus.CLOSED],
    [EscalationStatus.ACKNOWLEDGED, EscalationStatus.RESOLVED],
    [EscalationStatus.UNDER_REVIEW, EscalationStatus.CLOSED],
    [EscalationStatus.RESOLVED, EscalationStatus.UNDER_REVIEW],
    [EscalationStatus.CLOSED, EscalationStatus.RESOLVED],
    [EscalationStatus.CANCELLED, EscalationStatus.UNDER_REVIEW],
  ])('rejects moving an escalation from %s to %s', async (from, to) => {
    current.escalation = escalationRecord({ status: from });

    await expect(
      service.transitionEscalation(ADMISSION_ID, ESCALATION_ID, { targetStatus: to }, doctor),
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining('Invalid state') });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it.each(ALL_STATUSES.filter((s) => s !== EscalationStatus.OPEN))(
    'never lets a %s escalation go back to OPEN',
    async (from) => {
      current.escalation = escalationRecord({ status: from });

      await expect(
        service.transitionEscalation(
          ADMISSION_ID,
          ESCALATION_ID,
          { targetStatus: EscalationStatus.OPEN },
          doctor,
        ),
      ).rejects.toMatchObject({ statusCode: 400 });
    },
  );

  it.each([
    [EscalationStatus.OPEN, EscalationStatus.CANCELLED],
    [EscalationStatus.ACKNOWLEDGED, EscalationStatus.UNDER_REVIEW],
    [EscalationStatus.ACKNOWLEDGED, EscalationStatus.ESCALATED],
    [EscalationStatus.UNDER_REVIEW, EscalationStatus.ACTION_IN_PROGRESS],
    [EscalationStatus.ACTION_IN_PROGRESS, EscalationStatus.RESOLVED],
    [EscalationStatus.ESCALATED, EscalationStatus.UNDER_REVIEW],
    [EscalationStatus.RESOLVED, EscalationStatus.CLOSED],
  ])('allows moving an escalation from %s to %s and records the change', async (from, to) => {
    current.escalation = escalationRecord({ status: from });

    await service.transitionEscalation(ADMISSION_ID, ESCALATION_ID, { targetStatus: to }, doctor);

    expect(current.escalation.status).toBe(to);
    expect(tm.savedOf(ClinicalEscalationHistory)[0]).toMatchObject({
      fromStatus: from,
      toStatus: to,
      changedByUserId: doctor.id,
    });
  });

  it('refuses ACKNOWLEDGED as a plain transition so only the acknowledge action can set it', async () => {
    await expect(
      service.transitionEscalation(
        ADMISSION_ID,
        ESCALATION_ID,
        { targetStatus: EscalationStatus.ACKNOWLEDGED },
        doctor,
      ),
    ).rejects.toMatchObject({ message: expect.stringContaining('Use the acknowledge action') });
  });

  it('stamps the assessment time only the first time an escalation goes under review', async () => {
    const firstReview = new Date('2026-12-05T05:00:00Z');
    current.escalation = escalationRecord({
      status: EscalationStatus.ESCALATED,
      assessmentAt: firstReview,
    });

    await service.transitionEscalation(
      ADMISSION_ID,
      ESCALATION_ID,
      { targetStatus: EscalationStatus.UNDER_REVIEW },
      doctor,
    );

    expect(current.escalation.assessmentAt).toBe(firstReview);
  });

  it('queues a senior-clinician notification when an escalation is escalated further', async () => {
    current.escalation = escalationRecord({ status: EscalationStatus.ACKNOWLEDGED });

    await service.transitionEscalation(
      ADMISSION_ID,
      ESCALATION_ID,
      { targetStatus: EscalationStatus.ESCALATED },
      doctor,
    );

    expect(mocks.recordEvent).toHaveBeenCalledWith(
      tm,
      expect.objectContaining({ eventType: NotificationType.CLINICAL_ESCALATION_ESCALATED }),
    );
    expect(current.escalation.assignedRecipientUserId).toBe(DOCTOR_ID);
  });

  it('lets an OPEN escalation be resolved directly, without acknowledgement first', async () => {
    await service.resolveEscalation(
      ADMISSION_ID,
      ESCALATION_ID,
      { clinicalResponseNotes: 'Reviewed at bedside' },
      doctor,
    );

    expect(current.escalation?.status).toBe(EscalationStatus.RESOLVED);
    expect(current.escalation?.acknowledgedAt).toBeNull();
  });

  it('lets an already RESOLVED escalation be resolved again, replacing who resolved it', async () => {
    const firstResolvedAt = new Date('2026-12-05T05:00:00Z');
    current.escalation = escalationRecord({
      status: EscalationStatus.RESOLVED,
      resolvedAt: firstResolvedAt,
      resolvedByUserId: 'doctor-2',
    });

    await service.resolveEscalation(
      ADMISSION_ID,
      ESCALATION_ID,
      { clinicalResponseNotes: 'Second note' },
      doctor,
    );

    // SRS REQ-7.10 differs: confirm (alert records should be immutable)
    expect(current.escalation.resolvedByUserId).toBe(doctor.id);
    expect(current.escalation.resolvedAt).not.toBe(firstResolvedAt);
  });

  it.each([EscalationStatus.CLOSED, EscalationStatus.CANCELLED])(
    'refuses to resolve a %s escalation',
    async (status) => {
      current.escalation = escalationRecord({ status });

      await expect(
        service.resolveEscalation(
          ADMISSION_ID,
          ESCALATION_ID,
          { clinicalResponseNotes: 'n/a' },
          doctor,
        ),
      ).rejects.toMatchObject({ statusCode: 409 });
    },
  );
});

describe('Acknowledging an alert', () => {
  it('lets the doctor the alert was sent to acknowledge it', async () => {
    await service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, doctor);

    const [sql, params] = tm.query.mock.calls[0];
    expect(sql).toContain('"acknowledged_at" = now()');
    expect(params).toEqual([ESCALATION_ID, EscalationStatus.ACKNOWLEDGED, DOCTOR_ID]);
    expect(tm.savedOf(ClinicalEscalationHistory)[0]).toMatchObject({
      fromStatus: EscalationStatus.OPEN,
      toStatus: EscalationStatus.ACKNOWLEDGED,
    });
    expect(mocks.emitState).toHaveBeenCalledWith(ESCALATION_ID, AlertStateChange.ACKNOWLEDGED);
  });

  it('also fills in the delivered time if the receipt never arrived', async () => {
    await service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, doctor);

    expect(tm.query.mock.calls[0][0]).toContain('"delivered_at" = COALESCE("delivered_at", now())');
  });

  it('locks the escalation row while acknowledging', async () => {
    await service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, doctor);

    expect(tm.findOne).toHaveBeenCalledWith(
      ClinicalEscalation,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
  });

  it.each([
    ['another doctor', otherDoctor],
    ['a nurse', nurse],
  ])('refuses acknowledgement from %s', async (_label, actor) => {
    await expect(
      service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, actor),
    ).rejects.toMatchObject({ statusCode: 403, code: 'ALERT_ACK_NOT_RECIPIENT' });
    expect(tm.query).not.toHaveBeenCalled();
    expect(mocks.emitState).not.toHaveBeenCalled();
  });

  it.each([EscalationStatus.ACKNOWLEDGED, EscalationStatus.RESOLVED, EscalationStatus.CANCELLED])(
    'refuses to acknowledge an alert that is already %s',
    async (status) => {
      current.escalation = escalationRecord({ status });

      await expect(
        service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, doctor),
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(tm.query).not.toHaveBeenCalled();
    },
  );

  it('still accepts acknowledgement after the alert has timed out', async () => {
    current.escalation = escalationRecord({ timedOutAt: new Date('2026-12-05T04:32:00Z') });

    await service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, doctor);

    expect(mocks.emitState).toHaveBeenCalledWith(ESCALATION_ID, AlertStateChange.ACKNOWLEDGED);
  });

  it('lets any doctor with access acknowledge an alert that has no recipient', async () => {
    current.escalation = escalationRecord({ assignedRecipientUserId: null });

    await service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, otherDoctor);

    // SRS REQ-7.2 differs: confirm (SRS sends alerts only to the attending doctor)
    expect(mocks.assertCanAccessAdmission).toHaveBeenCalledWith(
      otherDoctor,
      ADMISSION_ID,
      null,
      null,
      'ALERT_ACKNOWLEDGE',
      tm,
    );
    expect(tm.query).toHaveBeenCalledTimes(1);
  });

  it('refuses a nurse acknowledging an alert that has no recipient', async () => {
    current.escalation = escalationRecord({ assignedRecipientUserId: null });

    await expect(
      service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, nurse),
    ).rejects.toMatchObject({ code: 'ALERT_ACK_DENIED' });
  });

  it('reports an unknown escalation as not found', async () => {
    current.escalation = null;

    await expect(
      service.acknowledgeEscalation(ADMISSION_ID, ESCALATION_ID, {}, doctor),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('Raising an escalation', () => {
  it('names the patient by Ref ID, bed and reason in the alert, never by name', async () => {
    tm.onFindOne(BedAllocationHistory, () =>
      makeEntity(BedAllocationHistory, { bed: makeEntity(Bed, { bedNumber: 'B-03' }) }),
    );

    await service.createEscalation(
      ADMISSION_ID,
      { reason: EscalationReason.FETAL_DISTRESS },
      nurse,
    );

    expect(mocks.recordEvent).toHaveBeenCalledWith(
      tm,
      expect.objectContaining({
        payload: expect.objectContaining({
          title: 'Emergency escalation: Fetal distress',
          safeMessage: 'LR-2612-0007 · Bed B-03',
        }),
      }),
    );
  });

  it('moves the care plan to EMERGENCY_CESAREAN and saves an OPEN alert for the recipient', async () => {
    const result = await service.createEscalation(
      ADMISSION_ID,
      { reason: EscalationReason.FETAL_DISTRESS },
      nurse,
    );

    expect(current.admission?.currentCarePlan).toBe(CarePlanState.EMERGENCY_CESAREAN);
    expect(tm.savedOf(CarePlanTransition)[0]).toMatchObject({
      previousState: CarePlanState.NORMAL_DELIVERY,
      newState: CarePlanState.EMERGENCY_CESAREAN,
      isEmergency: true,
    });
    expect(result).toMatchObject({
      status: EscalationStatus.OPEN,
      assignedRecipientUserId: DOCTOR_ID,
      category: EscalationCategory.FETAL,
      priority: EscalationPriority.EMERGENCY,
      clinicalReason: 'Fetal distress',
    });
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('numbers escalations ESC-YYYYMM-NNNN from the database sequence inside the transaction', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T04:30:00Z'));
    current.sequenceValue = 5;

    const result = await service.createEscalation(
      ADMISSION_ID,
      { reason: EscalationReason.FAILURE_TO_PROGRESS },
      nurse,
    );

    expect(result.escalationReferenceId).toBe('ESC-202612-0005');
    expect(tm.query).toHaveBeenCalledWith(
      expect.stringContaining('seq_escalation_reference_number'),
    );
    expect(dataSource.getRepository).not.toHaveBeenCalled();
  });

  it('takes the month from Colombo time, so 00:30 on the 1st is already the new month', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 2027-01-01 00:30 in Colombo is still 2026-12-31 in UTC.
    vi.setSystemTime(new Date('2026-12-31T19:00:00Z'));
    current.sequenceValue = 12;

    const result = await service.createEscalation(
      ADMISSION_ID,
      { reason: EscalationReason.FETAL_DISTRESS },
      nurse,
    );

    expect(result.escalationReferenceId).toBe('ESC-202701-0012');
  });

  it('still records the alert when no doctor can be found to receive it', async () => {
    mocks.resolveRecipient.mockResolvedValue(null);

    const result = await service.createEscalation(
      ADMISSION_ID,
      { reason: EscalationReason.MATERNAL_COMPLICATION },
      nurse,
    );

    expect(result.assignedRecipientUserId).toBeNull();
    expect(result.status).toBe(EscalationStatus.OPEN);
  });

  it('refuses a second escalation while the patient is already on EMERGENCY_CESAREAN', async () => {
    current.admission = admissionRecord({ currentCarePlan: CarePlanState.EMERGENCY_CESAREAN });
    current.escalation = escalationRecord({ deliveredAt: new Date('2026-12-05T04:30:05Z') });

    await expect(
      service.createEscalation(ADMISSION_ID, { reason: EscalationReason.OTHER }, nurse),
    ).rejects.toMatchObject({
      code: 'ALREADY_ESCALATED',
      details: {
        escalationId: ESCALATION_ID,
        alertState: AlertReceiptState.DELIVERED,
        timedOut: false,
      },
    });
    expect(tm.savedOf(ClinicalEscalation)).toHaveLength(0);
  });

  it.each([CarePlanState.DELIVERED, CarePlanState.DISCHARGED])(
    'refuses to escalate a patient whose care plan is %s',
    async (plan) => {
      current.admission = admissionRecord({ currentCarePlan: plan });

      await expect(
        service.createEscalation(ADMISSION_ID, { reason: EscalationReason.OTHER }, nurse),
      ).rejects.toMatchObject({ code: 'CARE_PLAN_NOT_ESCALATABLE' });
    },
  );

  it('refuses to escalate an admission that is no longer active', async () => {
    current.admission = admissionRecord({ status: AdmissionStatus.DISCHARGED });

    await expect(
      service.createEscalation(ADMISSION_ID, { reason: EscalationReason.OTHER }, nurse),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
  });

  it('refuses to send the alert to a chosen user who is not an active doctor', async () => {
    tm.onFindOne(User, () =>
      makeEntity(User, {
        id: 'nurse-2',
        isActive: true,
        role: { name: UserRole.NURSE_STAFF } as User['role'],
      }),
    );

    await expect(
      service.createEscalation(
        ADMISSION_ID,
        { reason: EscalationReason.OTHER, assignedRecipientUserId: 'nurse-2' },
        nurse,
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('Reversing an escalation', () => {
  beforeEach(() => {
    current.admission = admissionRecord({ currentCarePlan: CarePlanState.EMERGENCY_CESAREAN });
  });

  it('refuses a reversal by anyone other than a doctor', async () => {
    await expect(
      service.reverseEscalation(ADMISSION_ID, ESCALATION_ID, { reason: 'Mistake' }, nurse),
    ).rejects.toMatchObject({ code: 'ROLE_NOT_AUTHORIZED' });
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('restores the care plan the patient had before the escalation and keeps the reason', async () => {
    await service.reverseEscalation(
      ADMISSION_ID,
      ESCALATION_ID,
      { reason: 'FHR recovered' },
      doctor,
    );

    expect(current.admission?.currentCarePlan).toBe(CarePlanState.NORMAL_DELIVERY);
    expect(current.escalation).toMatchObject({
      reversedByUserId: doctor.id,
      reversalReason: 'FHR recovered',
      status: EscalationStatus.OPEN,
    });
    expect(mocks.emitState).toHaveBeenCalledWith(ESCALATION_ID, AlertStateChange.REVERSED);
  });

  it('lets a doctor reverse an alert that was cancelled while the care plan stayed escalated', async () => {
    current.escalation = escalationRecord({ status: EscalationStatus.CANCELLED });

    await service.reverseEscalation(ADMISSION_ID, ESCALATION_ID, { reason: 'CTG normal' }, doctor);

    expect(current.admission?.currentCarePlan).toBe(CarePlanState.NORMAL_DELIVERY);
  });

  it('refuses to reverse the same escalation twice', async () => {
    current.escalation = escalationRecord({ reversedAt: new Date() });

    await expect(
      service.reverseEscalation(ADMISSION_ID, ESCALATION_ID, { reason: 'Again' }, doctor),
    ).rejects.toMatchObject({ code: 'ALREADY_REVERSED' });
    expect(mocks.emitState).not.toHaveBeenCalled();
  });
});

describe('Escalating the same admission again', () => {
  beforeEach(() => {
    // Acknowledge writes through SQL; apply it to the saved alert so later steps see it.
    tm.query.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (sql.includes('nextval')) return [{ seq_val: String(current.sequenceValue++) }];
      if (sql.includes('"acknowledged_at" = now()')) {
        const alert = tm.savedOf(ClinicalEscalation).find((e) => e.id === params?.[0]);
        Object.assign(alert ?? {}, {
          status: params?.[1],
          acknowledgedAt: new Date(),
          acknowledgedByUserId: params?.[2],
          deliveredAt: alert?.deliveredAt ?? new Date(),
        });
      }
      return [];
    });
  });

  async function escalateAndAcknowledge() {
    const first = await service.createEscalation(
      ADMISSION_ID,
      { reason: EscalationReason.FETAL_DISTRESS },
      nurse,
    );
    await service.acknowledgeEscalation(ADMISSION_ID, first.id, {}, doctor);
    return first;
  }

  it('allows a new escalation after the doctor reverses an acknowledged one', async () => {
    const first = await escalateAndAcknowledge();
    await service.reverseEscalation(ADMISSION_ID, first.id, { reason: 'CTG recovered' }, doctor);
    expect(current.admission?.currentCarePlan).toBe(CarePlanState.NORMAL_DELIVERY);

    const second = await service.createEscalation(
      ADMISSION_ID,
      { reason: EscalationReason.FAILURE_TO_PROGRESS },
      nurse,
    );

    expect(second.id).not.toBe(first.id);
    expect(second.status).toBe(EscalationStatus.OPEN);
    expect(second.escalationReferenceId).not.toBe(first.escalationReferenceId);
    expect(current.admission?.currentCarePlan).toBe(CarePlanState.EMERGENCY_CESAREAN);
    expect(new Set(tm.savedOf(ClinicalEscalation)).size).toBe(2);
  });

  it('still refuses a new escalation while the acknowledged one is in force', async () => {
    const first = await escalateAndAcknowledge();

    await expect(
      service.createEscalation(ADMISSION_ID, { reason: EscalationReason.OTHER }, nurse),
    ).rejects.toMatchObject({
      code: 'ALREADY_ESCALATED',
      details: { escalationId: first.id, alertState: AlertReceiptState.ACKNOWLEDGED },
    });
    expect(new Set(tm.savedOf(ClinicalEscalation)).size).toBe(1);
  });

  it('refuses to cancel the alert while its care plan change is in force', async () => {
    const first = await escalateAndAcknowledge();

    await expect(
      service.transitionEscalation(
        ADMISSION_ID,
        first.id,
        { targetStatus: EscalationStatus.CANCELLED },
        doctor,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: 'ESCALATION_NOT_REVERSED' });
    expect(current.admission?.currentCarePlan).toBe(CarePlanState.EMERGENCY_CESAREAN);
    await expect(
      service.createEscalation(ADMISSION_ID, { reason: EscalationReason.OTHER }, nurse),
    ).rejects.toMatchObject({ code: 'ALREADY_ESCALATED' });
  });

  it('allows cancelling the alert once the escalation has been reversed', async () => {
    const first = await escalateAndAcknowledge();
    await service.reverseEscalation(ADMISSION_ID, first.id, { reason: 'CTG recovered' }, doctor);

    const cancelled = await service.transitionEscalation(
      ADMISSION_ID,
      first.id,
      { targetStatus: EscalationStatus.CANCELLED },
      doctor,
    );

    expect(cancelled.status).toBe(EscalationStatus.CANCELLED);
  });
});
