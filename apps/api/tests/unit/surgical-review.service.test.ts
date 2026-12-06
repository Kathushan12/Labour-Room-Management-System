import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionStatus,
  AnaesthesiaReviewStatus,
  CaesareanDecision,
  NotificationPriority,
  NotificationType,
  SurgicalReviewStatus,
  TheatreReadinessStatus,
  UserRole,
} from '@lrms/shared';
import { Admission } from '../../src/database/entities/Admission.js';
import { SurgicalReview } from '../../src/database/entities/SurgicalReview.js';
import { User } from '../../src/database/entities/User.js';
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
  toSurgicalReviewDto: (row: object) => ({ ...row }),
}));

import { SurgicalReviewService } from '../../src/modules/clinical-care/surgical-review.service.js';

const ADMISSION_ID = 'adm-1';
const doctor = { id: 'doc-1', role: UserRole.DOCTOR } as unknown as RequestUser;
const nurse = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;

let tm: FakeManager;
let service: SurgicalReviewService;
let admission: Admission | null;
let review: SurgicalReview | null;
let consultant: User | null;

function makeReview(status: SurgicalReviewStatus) {
  return makeEntity(SurgicalReview, {
    id: 'sr-1',
    admissionId: ADMISSION_ID,
    reviewReferenceId: 'SR-202612-0001',
    status,
    theatreReadyAt: null,
  });
}

function eventOf(type: NotificationType) {
  return mocks.recordEvent.mock.calls
    .map((call) => (call as unknown[])[1] as { eventType: string; payload: object })
    .find((e) => e.eventType === type);
}

beforeEach(() => {
  vi.clearAllMocks();
  tm = createFakeManager();
  const dataSource = createFakeDataSource(tm);
  dataSource.getRepository.mockImplementation(() => ({ count: async () => 2 }));
  service = new SurgicalReviewService(asDataSource(dataSource));

  admission = makeEntity(Admission, { id: ADMISSION_ID, status: AdmissionStatus.ADMITTED });
  review = makeReview(SurgicalReviewStatus.REVIEW_REQUESTED);
  consultant = makeEntity(User, { id: 'cons-1' });

  tm.onFindOne(Admission, () => admission);
  tm.onFindOne(User, () => consultant);
  tm.onFindOne(SurgicalReview, (opts) => {
    const id = (opts as { where: { id: string } }).where.id;
    return tm.savedOf(SurgicalReview).find((r) => r.id === id) ?? review;
  });
});

describe('requestSurgicalReview', () => {
  it('opens a review, audits it and sends an urgent alert to the consultant', async () => {
    await service.requestSurgicalReview(
      ADMISSION_ID,
      { clinicalIndication: 'Failure to progress', consultantUserId: 'cons-1' },
      nurse,
    );
    const [saved] = tm.savedOf(SurgicalReview);
    expect(saved).toMatchObject({
      status: SurgicalReviewStatus.REVIEW_REQUESTED,
      caesareanDecision: CaesareanDecision.CONSIDERED,
      anaesthesiaReviewStatus: AnaesthesiaReviewStatus.PENDING,
      theatreReadinessStatus: TheatreReadinessStatus.NOT_INITIATED,
      requestedByUserId: 'nurse-1',
    });
    expect(saved.reviewReferenceId).toMatch(/^SR-\d{6}-0003$/);
    expect(tm.savedOf(AuditLog)[0].action).toBe('SURGICAL_REVIEW_REQUESTED');
    expect(eventOf(NotificationType.SURGICAL_REVIEW_REQUESTED)?.payload).toMatchObject({
      priority: NotificationPriority.URGENT,
      recipientUserId: 'cons-1',
    });
    expect(mocks.dispatchNow).toHaveBeenCalled();
  });

  it('refuses an unknown consultant', async () => {
    consultant = null;
    await expect(
      service.requestSurgicalReview(
        ADMISSION_ID,
        { clinicalIndication: 'Failure to progress', consultantUserId: 'ghost' },
        nurse,
      ),
    ).rejects.toThrow('Nominated consultant user not found');
    expect(tm.savedOf(SurgicalReview)).toHaveLength(0);
  });
});

describe('recordConsultantDecision', () => {
  const approve = {
    caesareanDecision: CaesareanDecision.APPROVED_FOR_THEATRE,
    decisionRationale: 'Fetal distress',
  };

  it('only a doctor can decide', async () => {
    await expect(service.recordConsultantDecision('sr-1', approve, nurse)).rejects.toThrow(
      /Only medical officers/,
    );
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('approval for theatre moves to preparation with an emergency alert', async () => {
    await service.recordConsultantDecision('sr-1', approve, doctor);
    expect(review).toMatchObject({
      status: SurgicalReviewStatus.PREPARATION_IN_PROGRESS,
      caesareanDecision: CaesareanDecision.APPROVED_FOR_THEATRE,
      consultantUserId: 'doc-1',
    });
    expect(review?.decisionRecordedAt).toBeInstanceOf(Date);
    expect(eventOf(NotificationType.SURGICAL_DECISION_RECORDED)?.payload).toMatchObject({
      priority: NotificationPriority.EMERGENCY,
    });
  });

  it('any other decision is recorded with an urgent alert', async () => {
    await service.recordConsultantDecision(
      'sr-1',
      { caesareanDecision: CaesareanDecision.NOT_INDICATED, decisionRationale: 'Progressing' },
      doctor,
    );
    expect(review?.status).toBe(SurgicalReviewStatus.DECISION_RECORDED);
    expect(eventOf(NotificationType.SURGICAL_DECISION_RECORDED)?.payload).toMatchObject({
      priority: NotificationPriority.URGENT,
    });
  });

  it('refuses a finished review or a closed admission', async () => {
    review = makeReview(SurgicalReviewStatus.CANCELLED);
    await expect(service.recordConsultantDecision('sr-1', approve, doctor)).rejects.toThrow(
      /terminal state/,
    );

    review = makeReview(SurgicalReviewStatus.REVIEW_REQUESTED);
    admission!.status = AdmissionStatus.DISCHARGED;
    await expect(service.recordConsultantDecision('sr-1', approve, doctor)).rejects.toMatchObject({
      code: 'ADMISSION_NOT_ACTIVE',
    });
    expect(review.status).toBe(SurgicalReviewStatus.REVIEW_REQUESTED);
  });
});

describe('updateCoordination', () => {
  it('stamps theatre ready once and keeps the first time', async () => {
    review = makeReview(SurgicalReviewStatus.PREPARATION_IN_PROGRESS);
    await service.updateCoordination(
      'sr-1',
      {
        anaesthesiaReviewStatus: AnaesthesiaReviewStatus.REVIEWED_CLEAR,
        theatreReadinessStatus: TheatreReadinessStatus.THEATRE_READY,
      },
      nurse,
    );
    const firstReady = review.theatreReadyAt;
    expect(firstReady).toBeInstanceOf(Date);
    expect(review.anaesthesiaReviewStatus).toBe(AnaesthesiaReviewStatus.REVIEWED_CLEAR);

    await service.updateCoordination(
      'sr-1',
      { theatreReadinessStatus: TheatreReadinessStatus.THEATRE_READY },
      nurse,
    );
    expect(review.theatreReadyAt).toBe(firstReady);
  });

  it('hands over to theatre and records the time', async () => {
    review = makeReview(SurgicalReviewStatus.PREPARATION_IN_PROGRESS);
    await service.updateCoordination(
      'sr-1',
      { targetStatus: SurgicalReviewStatus.READY_FOR_HANDOVER, handoverNotes: 'To theatre 2' },
      nurse,
    );
    expect(review).toMatchObject({
      status: SurgicalReviewStatus.READY_FOR_HANDOVER,
      handoverNotes: 'To theatre 2',
    });
    expect(review.handedOverAt).toBeInstanceOf(Date);
    expect(tm.savedOf(AuditLog)[0].action).toBe('SURGICAL_COORDINATION_UPDATED');
  });

  it('refuses a status jump the workflow does not allow', async () => {
    await expect(
      service.updateCoordination(
        'sr-1',
        { targetStatus: SurgicalReviewStatus.READY_FOR_HANDOVER },
        nurse,
      ),
    ).rejects.toThrow(/Invalid surgical status transition/);
  });

  it('refuses updates after handover', async () => {
    review = makeReview(SurgicalReviewStatus.READY_FOR_HANDOVER);
    await expect(
      service.updateCoordination('sr-1', { handoverNotes: 'late note' }, nurse),
    ).rejects.toThrow(/terminal state/);
  });

  it('on a closed admission allows only cancelling the review', async () => {
    admission!.status = AdmissionStatus.TRANSFERRED;
    await expect(
      service.updateCoordination(
        'sr-1',
        { theatreReadinessStatus: TheatreReadinessStatus.THEATRE_NOTIFIED },
        nurse,
      ),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });

    await service.updateCoordination(
      'sr-1',
      { targetStatus: SurgicalReviewStatus.CANCELLED },
      nurse,
    );
    expect(review?.status).toBe(SurgicalReviewStatus.CANCELLED);
  });
});
