import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionStatus,
  CarePlanLifecycleState,
  CarePlanReviewOutcome,
  NotificationPriority,
  NotificationType,
  UserRole,
} from '@lrms/shared';
import { Admission } from '../../src/database/entities/Admission.js';
import { ClinicalCarePlan } from '../../src/database/entities/ClinicalCarePlan.js';
import { ClinicalCarePlanVersion } from '../../src/database/entities/ClinicalCarePlanVersion.js';
import { ClinicalCarePlanReview } from '../../src/database/entities/ClinicalCarePlanReview.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import {
  asDataSource,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  recordEvent: vi.fn(async () => undefined),
  dispatchNow: vi.fn(async () => undefined),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/modules/realtime/outbox.service.js', () => ({
  outboxService: { recordEvent: mocks.recordEvent },
}));
vi.mock('../../src/modules/realtime/notification-dispatcher.service.js', () => ({
  notificationDispatcherService: { dispatchNow: mocks.dispatchNow },
}));
vi.mock('../../src/modules/clinical-care/clinical-care.dto.js', () => ({
  toCarePlanDto: (row: object) => ({ ...row }),
  toCarePlanReviewDto: (row: object) => ({ ...row }),
}));

import { ClinicalCarePlanService } from '../../src/modules/clinical-care/clinical-care-plan.service.js';

const ADMISSION_ID = 'adm-1';
const doctor = { id: 'doc-1', role: UserRole.DOCTOR } as unknown as RequestUser;
const nurse = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;

const content = {
  title: 'Induction of labour',
  assessmentSummary: 'Term, reassuring CTG',
  objectives: ['Safe vaginal delivery'],
  plannedActions: ['4-hourly VE'],
};

let tm: FakeManager;
let service: ClinicalCarePlanService;
let admission: Admission | null;
let plan: ClinicalCarePlan | null;
let existingPlans: number;

function audits(): string[] {
  return tm.savedOf(AuditLog).map((a) => a.action);
}

function makePlan(state: CarePlanLifecycleState) {
  return makeEntity(ClinicalCarePlan, {
    id: 'plan-1',
    admissionId: ADMISSION_ID,
    carePlanReferenceId: 'CP-202612-0001',
    currentState: state,
    currentVersionNumber: 1,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  tm = createFakeManager();
  const dataSource = createFakeDataSource(tm);
  dataSource.getRepository.mockImplementation(() => ({ count: async () => existingPlans }));
  service = new ClinicalCarePlanService(asDataSource(dataSource));

  admission = makeEntity(Admission, { id: ADMISSION_ID, status: AdmissionStatus.ADMITTED });
  plan = makePlan(CarePlanLifecycleState.ACTIVE);
  existingPlans = 6;

  tm.onFindOne(Admission, () => admission);
  tm.onFindOne(ClinicalCarePlan, (opts) => {
    const id = (opts as { where: { id: string } }).where.id;
    return tm.savedOf(ClinicalCarePlan).find((p) => p.id === id) ?? plan;
  });
  tm.onFindOne(ClinicalCarePlanReview, (opts) => {
    const id = (opts as { where: { id: string } }).where.id;
    return tm.savedOf(ClinicalCarePlanReview).find((r) => r.id === id) ?? null;
  });
  tm.createQueryBuilder.mockImplementation(() => {
    const qb = {
      setLock: () => qb,
      where: () => qb,
      getOne: async () => plan,
    };
    return qb;
  });
});

describe('createCarePlan', () => {
  it('starts a draft with version 1 and a sequential reference', async () => {
    await service.createCarePlan(ADMISSION_ID, content as never, nurse);

    const [saved] = tm.savedOf(ClinicalCarePlan);
    expect(saved.currentState).toBe(CarePlanLifecycleState.DRAFT);
    expect(saved.carePlanReferenceId).toMatch(/^CP-\d{6}-0007$/);
    expect(tm.savedOf(ClinicalCarePlanVersion)[0]).toMatchObject({
      versionNumber: 1,
      title: 'Induction of labour',
      createdByUserId: 'nurse-1',
    });
    expect(audits()).toEqual(['CLINICAL_CARE_PLAN_CREATED']);
    expect(mocks.recordEvent).not.toHaveBeenCalled();
  });

  it('submitting for approval notifies the responsible doctor', async () => {
    await service.createCarePlan(
      ADMISSION_ID,
      { ...content, submitForApproval: true, responsibleDoctorId: 'doc-1' } as never,
      nurse,
    );
    expect(tm.savedOf(ClinicalCarePlan)[0].currentState).toBe(
      CarePlanLifecycleState.PENDING_APPROVAL,
    );
    expect(audits()).toEqual(['CLINICAL_CARE_PLAN_SUBMITTED']);
    expect(mocks.recordEvent).toHaveBeenCalledWith(
      tm,
      expect.objectContaining({
        eventType: NotificationType.CARE_PLAN_APPROVAL_REQUIRED,
        payload: expect.objectContaining({ responsibleDoctorId: 'doc-1' }),
      }),
    );
    expect(mocks.dispatchNow).toHaveBeenCalled();
  });

  it('refuses a missing or closed admission', async () => {
    admission!.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.createCarePlan(ADMISSION_ID, content as never, nurse),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    admission = null;
    await expect(service.createCarePlan(ADMISSION_ID, content as never, nurse)).rejects.toThrow(
      'Admission episode not found',
    );
  });
});

describe('transitionCarePlan', () => {
  it('only a doctor can approve a plan into ACTIVE', async () => {
    plan = makePlan(CarePlanLifecycleState.PENDING_APPROVAL);
    await expect(
      service.transitionCarePlan(
        'plan-1',
        ADMISSION_ID,
        { targetState: CarePlanLifecycleState.ACTIVE },
        nurse,
      ),
    ).rejects.toMatchObject({ code: 'ROLE_NOT_AUTHORIZED' });
    expect(plan.currentState).toBe(CarePlanLifecycleState.PENDING_APPROVAL);

    await service.transitionCarePlan(
      'plan-1',
      ADMISSION_ID,
      { targetState: CarePlanLifecycleState.ACTIVE },
      doctor,
    );
    expect(plan).toMatchObject({
      currentState: CarePlanLifecycleState.ACTIVE,
      approvedByUserId: 'doc-1',
    });
    expect(plan.approvedAt).toBeInstanceOf(Date);
    expect(audits()).toEqual(['CLINICAL_CARE_PLAN_APPROVED']);
    expect(mocks.recordEvent).toHaveBeenCalledWith(
      tm,
      expect.objectContaining({ eventType: NotificationType.CARE_PLAN_APPROVED }),
    );
  });

  it('refuses transitions the lifecycle does not allow', async () => {
    plan = makePlan(CarePlanLifecycleState.DRAFT);
    await expect(
      service.transitionCarePlan(
        'plan-1',
        ADMISSION_ID,
        { targetState: CarePlanLifecycleState.ACTIVE },
        doctor,
      ),
    ).rejects.toMatchObject({ code: 'CARE_PLAN_STATE_CONFLICT' });

    plan = makePlan(CarePlanLifecycleState.COMPLETED);
    await expect(
      service.transitionCarePlan(
        'plan-1',
        ADMISSION_ID,
        { targetState: CarePlanLifecycleState.CANCELLED },
        doctor,
      ),
    ).rejects.toMatchObject({ code: 'CARE_PLAN_STATE_CONFLICT' });
  });

  it('records the reason on an ordinary state change', async () => {
    await service.transitionCarePlan(
      'plan-1',
      ADMISSION_ID,
      { targetState: CarePlanLifecycleState.ON_HOLD, reason: 'Transferred to theatre' },
      nurse,
    );
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({
      action: 'CLINICAL_CARE_PLAN_STATE_CHANGED',
      details: expect.objectContaining({
        previousState: CarePlanLifecycleState.ACTIVE,
        newState: CarePlanLifecycleState.ON_HOLD,
        reason: 'Transferred to theatre',
      }),
    });
  });

  it('on a closed admission allows only completing or cancelling the plan', async () => {
    admission!.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.transitionCarePlan(
        'plan-1',
        ADMISSION_ID,
        { targetState: CarePlanLifecycleState.REVIEW_REQUIRED },
        doctor,
      ),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });

    await service.transitionCarePlan(
      'plan-1',
      ADMISSION_ID,
      { targetState: CarePlanLifecycleState.COMPLETED },
      doctor,
    );
    expect(plan?.currentState).toBe(CarePlanLifecycleState.COMPLETED);
  });

  it('throws when the plan is not on this admission', async () => {
    plan = null;
    await expect(
      service.transitionCarePlan(
        'plan-1',
        'other-adm',
        { targetState: CarePlanLifecycleState.ON_HOLD },
        doctor,
      ),
    ).rejects.toThrow('Clinical care plan not found');
  });
});

describe('amendCarePlan', () => {
  const amendment = { ...content, title: 'Caesarean section', changeReason: 'Failed induction' };

  it('adds a new version and keeps the old one', async () => {
    await service.amendCarePlan('plan-1', ADMISSION_ID, amendment as never, doctor);
    expect(plan?.currentVersionNumber).toBe(2);
    expect(tm.savedOf(ClinicalCarePlanVersion)[0]).toMatchObject({
      versionNumber: 2,
      changeReason: 'Failed induction',
    });
    expect(tm.savedOf(AuditLog)[0].details).toMatchObject({ previousVersion: 1, newVersion: 2 });
  });

  it('refuses a plan that is not active, or a closed admission', async () => {
    plan = makePlan(CarePlanLifecycleState.DRAFT);
    await expect(
      service.amendCarePlan('plan-1', ADMISSION_ID, amendment as never, doctor),
    ).rejects.toMatchObject({ code: 'CARE_PLAN_STATE_CONFLICT' });

    plan = makePlan(CarePlanLifecycleState.ACTIVE);
    admission!.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.amendCarePlan('plan-1', ADMISSION_ID, amendment as never, doctor),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    expect(tm.savedOf(ClinicalCarePlanVersion)).toHaveLength(0);
  });
});

describe('recordReview', () => {
  it('a review asking for changes flags the plan for review, urgently if escalated', async () => {
    await service.recordReview(
      'plan-1',
      ADMISSION_ID,
      { reviewOutcome: CarePlanReviewOutcome.ESCALATION_REQUIRED, reviewNotes: 'FHR decels' },
      doctor,
    );
    expect(plan?.currentState).toBe(CarePlanLifecycleState.REVIEW_REQUIRED);
    expect(plan?.lastReviewedAt).toBeInstanceOf(Date);
    expect(mocks.recordEvent).toHaveBeenCalledWith(
      tm,
      expect.objectContaining({
        payload: expect.objectContaining({ priority: NotificationPriority.URGENT }),
      }),
    );
  });

  it('continuing as planned returns a flagged plan to active', async () => {
    plan = makePlan(CarePlanLifecycleState.REVIEW_REQUIRED);
    await service.recordReview(
      'plan-1',
      ADMISSION_ID,
      {
        reviewOutcome: CarePlanReviewOutcome.APPROPRIATE_CONTINUE,
        reviewNotes: 'Progressing well',
        nextReviewAt: '2026-12-06T10:00:00Z',
      },
      doctor,
    );
    expect(plan.currentState).toBe(CarePlanLifecycleState.ACTIVE);
    expect(plan.plannedReviewAt).toEqual(new Date('2026-12-06T10:00:00Z'));
    expect(tm.savedOf(ClinicalCarePlanReview)[0]).toMatchObject({ reviewedVersionNumber: 1 });
    expect(audits()).toEqual(['CLINICAL_CARE_PLAN_REVIEWED']);
  });

  it('refuses a review once the admission is closed', async () => {
    admission!.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.recordReview(
        'plan-1',
        ADMISSION_ID,
        { reviewOutcome: CarePlanReviewOutcome.APPROPRIATE_CONTINUE, reviewNotes: 'x' },
        doctor,
      ),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    expect(tm.savedOf(ClinicalCarePlanReview)).toHaveLength(0);
  });
});
