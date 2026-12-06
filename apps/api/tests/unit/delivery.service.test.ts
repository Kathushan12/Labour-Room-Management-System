import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionStatus,
  ApgarMinute,
  BedCleaningStatus,
  BedOccupancyStatus,
  BirthOutcome,
  CarePlanState,
  CreateDeliveryInput,
  DeliveryMode,
  DeliveryStatus,
  DischargeDestination,
  NewbornDischargeStatus,
  NewbornSex,
  RecordApgarInput,
  RegisterNewbornInput,
  UserRole,
} from '@lrms/shared';
import {
  Admission,
  ApgarAssessment,
  AuditLog,
  Bed,
  BedAllocationHistory,
  Delivery,
  Newborn,
  PostpartumDischargeAuthorization,
} from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { DeliveryService } from '../../src/modules/postpartum-delivery/delivery.service.js';
import {
  asDataSource,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  changeCarePlanState: vi.fn(),
  recordEvent: vi.fn(),
  emitBedUpdated: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/modules/admissions/care-plan-state.service.js', () => ({
  changeCarePlanState: mocks.changeCarePlanState,
}));
vi.mock('../../src/modules/realtime/outbox.service.js', () => ({
  outboxService: { recordEvent: mocks.recordEvent },
}));
vi.mock('../../src/modules/realtime/notification-dispatcher.service.js', () => ({
  notificationDispatcherService: { dispatchNow: () => Promise.resolve() },
}));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  emitBedUpdated: mocks.emitBedUpdated,
}));
vi.mock('../../src/modules/postpartum-delivery/delivery.dto.js', () => {
  const copy = (row: object) => ({ ...row });
  return {
    toApgarAssessmentDto: copy,
    toDeliveryDto: copy,
    toNewbornDto: copy,
    toPostpartumDischargeAuthorizationDto: copy,
    toPostpartumMaternalAssessmentDto: copy,
    toPostpartumNewbornAssessmentDto: copy,
  };
});

const ADMISSION_ID = 'admission-1';
const DELIVERY_ID = 'delivery-1';
const NEWBORN_ID = 'newborn-1';
const nurse = {
  id: 'nurse-1',
  username: 'nurse.fernando',
  role: UserRole.NURSE_STAFF,
  permissions: [],
} as unknown as RequestUser;
const doctor = {
  id: 'doctor-1',
  username: 'dr.perera',
  role: UserRole.DOCTOR,
  permissions: [],
} as unknown as RequestUser;

let tm: FakeManager;
let dataSource: ReturnType<typeof createFakeDataSource>;
let service: DeliveryService;
let admission: Admission;
let deliveries: Delivery[];
let newborns: Newborn[];

function deliveryInput(overrides: Partial<CreateDeliveryInput> = {}): CreateDeliveryInput {
  return {
    deliveryTimestamp: '2026-12-06T01:30:00Z',
    deliveryMode: DeliveryMode.NORMAL,
    deliveryLocation: 'Ward 18 - Labour Room',
    attendingDoctorId: doctor.id,
    estimatedBloodLossMl: 300,
    ...overrides,
  };
}

function newbornInput(overrides: Partial<RegisterNewbornInput> = {}): RegisterNewbornInput {
  return {
    birthOrder: 1,
    birthTimestamp: '2026-12-06T01:30:00Z',
    outcome: BirthOutcome.LIVE_BIRTH,
    sex: NewbornSex.FEMALE,
    birthWeightGrams: 3100,
    deliveredByUserId: doctor.id,
    ...overrides,
  };
}

function apgarInput(overrides: Partial<RecordApgarInput> = {}): RecordApgarInput {
  return {
    assessmentMinute: ApgarMinute.ONE_MIN,
    appearance: 1,
    pulse: 2,
    grimace: 2,
    activity: 2,
    respiration: 2,
    ...overrides,
  };
}

function auditActions(): string[] {
  return tm.savedOf(AuditLog).map((a) => a.action);
}

function byId<T extends { id: string }>(rows: T[], options: unknown): T | null {
  const where = (options as { where: Record<string, unknown> }).where;
  return (
    rows.find((row) =>
      Object.entries(where).every(([k, v]) => (row as Record<string, unknown>)[k] === v),
    ) ?? null
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  admission = makeEntity(Admission, {
    id: ADMISSION_ID,
    admissionReferenceId: 'LR-2612-0001',
    status: AdmissionStatus.ADMITTED,
    currentCarePlan: CarePlanState.NORMAL_DELIVERY,
  });
  deliveries = [
    makeEntity(Delivery, {
      id: DELIVERY_ID,
      admissionId: ADMISSION_ID,
      deliveryReferenceId: 'DEL-20261206-0001',
      status: DeliveryStatus.DRAFT,
      clinicalNotes: null,
    }),
  ];
  newborns = [
    makeEntity(Newborn, {
      id: NEWBORN_ID,
      deliveryId: DELIVERY_ID,
      admissionId: ADMISSION_ID,
      newbornReferenceId: 'NB-LR-2612-0001-1-ABCD',
      birthOrder: 1,
    }),
  ];

  tm = createFakeManager()
    .onFindOne(Admission, () => admission)
    .onFindOne(Delivery, (options) => byId(deliveries, options))
    .onFindOne(Newborn, (options) => byId(newborns, options));
  dataSource = createFakeDataSource(tm);
  const readRepository = {
    findOne: vi.fn(async (options: { where: { id: string } }) => ({ id: options.where.id })),
    findOneOrFail: vi.fn(async (options: { where: { id: string } }) => ({
      id: options.where.id,
    })),
    count: vi.fn(async () => 0),
    find: vi.fn(async () => []),
  };
  dataSource.getRepository.mockReturnValue(readRepository);
  service = new DeliveryService(asDataSource(dataSource));
});

describe('recording the delivery', () => {
  it('saves a draft delivery, moves the care plan to delivered and audits it', async () => {
    await service.createDelivery(ADMISSION_ID, deliveryInput(), nurse, '127.0.0.1', 'req-1');

    const saved = tm.savedOf(Delivery)[0];
    expect(saved).toMatchObject({
      admissionId: ADMISSION_ID,
      status: DeliveryStatus.DRAFT,
      deliveryMode: DeliveryMode.NORMAL,
      recordedByUserId: nurse.id,
      estimatedBloodLossMl: 300,
      responsibleMidwifeId: null,
    });
    expect(saved.deliveryReferenceId).toMatch(/^DEL-\d{8}-0001$/);
    expect(mocks.changeCarePlanState).toHaveBeenCalledWith(
      tm,
      admission,
      CarePlanState.DELIVERED,
      nurse.id,
      'Delivery recorded (NORMAL)',
      { ipAddress: '127.0.0.1', requestId: 'req-1' },
    );
    expect(auditActions()).toEqual(['DELIVERY_CREATED']);
    expect(mocks.recordEvent).toHaveBeenCalledTimes(1);
  });

  it('does not change the care plan again when it is already delivered', async () => {
    admission.currentCarePlan = CarePlanState.DELIVERED;
    await service.createDelivery(ADMISSION_ID, deliveryInput(), nurse, null, null);
    expect(mocks.changeCarePlanState).not.toHaveBeenCalled();
  });

  it('refuses a closed admission', async () => {
    admission.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.createDelivery(ADMISSION_ID, deliveryInput(), nurse, null, null),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('refuses a second delivery once one is finalized', async () => {
    deliveries[0].status = DeliveryStatus.FINALIZED;
    await expect(
      service.createDelivery(ADMISSION_ID, deliveryInput(), nurse, null, null),
    ).rejects.toMatchObject({ code: 'DUPLICATE_FINALIZED_DELIVERY' });
  });
});

describe('finalizing and amending the delivery', () => {
  it('lets the doctor finalize once and keeps the summary in the notes', async () => {
    deliveries[0].clinicalNotes = 'Uneventful';
    await service.finalizeDelivery(
      DELIVERY_ID,
      { clinicalSummary: 'Checked, all correct' },
      doctor,
      null,
      null,
    );

    expect(deliveries[0]).toMatchObject({
      status: DeliveryStatus.FINALIZED,
      finalizedByUserId: doctor.id,
      clinicalNotes: 'Uneventful\n\n[Finalization Summary by dr.perera]: Checked, all correct',
    });
    expect(auditActions()).toEqual(['DELIVERY_FINALIZED']);

    await expect(
      service.finalizeDelivery(DELIVERY_ID, {}, doctor, null, null),
    ).rejects.toMatchObject({ code: 'DELIVERY_ALREADY_FINALIZED' });
  });

  it('needs a reason to change a finalized delivery', async () => {
    deliveries[0].status = DeliveryStatus.FINALIZED;
    await expect(
      service.updateDelivery(DELIVERY_ID, { estimatedBloodLossMl: 500 }, doctor, null, null),
    ).rejects.toMatchObject({ code: 'AMENDMENT_REASON_REQUIRED' });

    await service.updateDelivery(
      DELIVERY_ID,
      { estimatedBloodLossMl: 500, amendmentReason: 'Weighed swabs' },
      doctor,
      null,
      null,
    );
    expect(deliveries[0]).toMatchObject({
      estimatedBloodLossMl: 500,
      amendmentReason: 'Weighed swabs',
    });
    expect(auditActions()).toEqual(['DELIVERY_UPDATED']);
  });

  it('reports a missing delivery', async () => {
    await expect(service.finalizeDelivery('missing', {}, doctor, null, null)).rejects.toMatchObject(
      { code: 'DELIVERY_NOT_FOUND' },
    );
  });
});

describe('registering a newborn', () => {
  beforeEach(() => {
    newborns.length = 0;
  });

  it('builds the newborn reference from the admission Ref ID and birth order', async () => {
    await service.registerNewborn(DELIVERY_ID, newbornInput(), nurse, null, null);

    const baby = tm.savedOf(Newborn)[0];
    expect(baby.newbornReferenceId).toMatch(/^NB-LR-2612-0001-1-[A-Z0-9]{1,4}$/);
    expect(baby).toMatchObject({
      admissionId: ADMISSION_ID,
      birthOrder: 1,
      birthWeightGrams: 3100,
      provisionalName: null,
    });
    expect(auditActions()).toEqual(['NEWBORN_REGISTERED', 'BIRTH_RECORD_CREATED']);
  });

  it('refuses the same birth order twice in one delivery', async () => {
    newborns.push(makeEntity(Newborn, { id: 'twin-1', deliveryId: DELIVERY_ID, birthOrder: 1 }));
    await expect(
      service.registerNewborn(DELIVERY_ID, newbornInput(), nurse, null, null),
    ).rejects.toMatchObject({ code: 'DUPLICATE_BIRTH_ORDER' });
  });

  it('turns a concurrent duplicate caught by the database into the same error', async () => {
    tm.save.mockImplementationOnce(async () => {
      throw Object.assign(new Error('duplicate'), {
        code: '23505',
        constraint: 'uq_delivery_birth_order',
      });
    });
    await expect(
      service.registerNewborn(DELIVERY_ID, newbornInput(), nurse, null, null),
    ).rejects.toMatchObject({ code: 'DUPLICATE_BIRTH_ORDER' });
  });
});

describe('Apgar score', () => {
  it('adds up the five signs on the server', async () => {
    await service.recordApgarAssessment(NEWBORN_ID, apgarInput(), nurse, null, null);

    expect(tm.savedOf(ApgarAssessment)[0]).toMatchObject({
      newbornId: NEWBORN_ID,
      admissionId: ADMISSION_ID,
      totalScore: 9,
      assessedByUserId: nurse.id,
      supersedesId: null,
    });
    expect(auditActions()).toEqual(['APGAR_RECORDED']);
  });

  it('records a correction as a new linked score', async () => {
    await service.recordApgarAssessment(
      NEWBORN_ID,
      apgarInput({ appearance: 2, supersedesId: 'apgar-1', supersedeReason: 'Recounted' }),
      nurse,
      null,
      null,
    );
    expect(tm.savedOf(ApgarAssessment)[0]).toMatchObject({
      totalScore: 10,
      supersedesId: 'apgar-1',
    });
    expect(auditActions()).toEqual(['APGAR_CORRECTED']);
  });

  it('refuses a total outside 0 to 10', async () => {
    await expect(
      service.recordApgarAssessment(NEWBORN_ID, apgarInput({ pulse: 5 }), nurse, null, null),
    ).rejects.toMatchObject({ code: 'INVALID_APGAR' });
  });

  it('reports a missing newborn', async () => {
    await expect(
      service.recordApgarAssessment('missing', apgarInput(), nurse, null, null),
    ).rejects.toMatchObject({ code: 'NEWBORN_NOT_FOUND' });
  });
});

describe('closed admission (read-only)', () => {
  beforeEach(() => {
    admission.status = AdmissionStatus.DISCHARGED;
  });

  it('refuses a new newborn, Apgar score or postpartum check', async () => {
    newborns.length = 0;
    await expect(
      service.registerNewborn(DELIVERY_ID, newbornInput(), nurse, null, null),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });

    newborns.push(
      makeEntity(Newborn, { id: NEWBORN_ID, deliveryId: DELIVERY_ID, admissionId: ADMISSION_ID }),
    );
    await expect(
      service.recordApgarAssessment(NEWBORN_ID, apgarInput(), doctor, null, null),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    await expect(
      service.createPostpartumMaternalAssessment(
        ADMISSION_ID,
        { pulseRate: 80 } as never,
        nurse,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    await expect(
      service.createPostpartumNewbornAssessment(NEWBORN_ID, {} as never, nurse, null, null),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });

    expect(tm.save).not.toHaveBeenCalled();
  });

  it('still lets a doctor correct an Apgar score', async () => {
    const correction = apgarInput({ supersedesId: 'apgar-1', supersedeReason: 'Recounted' });
    await expect(
      service.recordApgarAssessment(NEWBORN_ID, correction, nurse, null, null),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    await service.recordApgarAssessment(NEWBORN_ID, correction, doctor, null, null);
    expect(auditActions()).toEqual(['APGAR_CORRECTED']);
  });
});

describe('discharge', () => {
  const maternalDischarge = {
    dischargeDestination: DischargeDestination.POSTNATAL,
    maternalCondition: 'Stable',
    dischargeSummary: 'Normal delivery, no complications',
    followUpInstructions: 'Postnatal clinic in 6 weeks',
  };
  const babyDischarge = {
    dischargeDestination: 'With mother',
    newbornCondition: 'Well',
    dischargeStatus: NewbornDischargeStatus.DISCHARGED_WITH_MOTHER,
    dischargeSummary: 'Feeding well',
    followUpInstructions: 'BCG at clinic',
  };

  let allocation: BedAllocationHistory;
  let bed: Bed;

  beforeEach(() => {
    allocation = makeEntity(BedAllocationHistory, {
      id: 'allocation-1',
      admissionId: ADMISSION_ID,
      bedId: 'bed-1',
      releasedAt: null,
    });
    bed = makeEntity(Bed, {
      id: 'bed-1',
      wardId: 'ward-1',
      bedNumber: 'BED-01',
      occupancyStatus: BedOccupancyStatus.OCCUPIED,
      cleaningStatus: BedCleaningStatus.CLEAN,
    });
    tm.onFindOne(BedAllocationHistory, () => allocation).onFindOne(Bed, () => bed);
  });

  it('closes the admission, frees the bed for cleaning and tells the bed board', async () => {
    await service.authorizeMaternalDischarge(ADMISSION_ID, maternalDischarge, nurse, null, null);

    expect(admission.status).toBe(AdmissionStatus.DISCHARGED);
    expect(admission.dischargedAt).toBeInstanceOf(Date);
    expect(allocation).toMatchObject({
      releasedByUserId: nurse.id,
      releaseReason: 'MATERNAL_DISCHARGE',
    });
    expect(bed).toMatchObject({
      occupancyStatus: BedOccupancyStatus.AVAILABLE,
      cleaningStatus: BedCleaningStatus.CLEANING_REQUIRED,
    });
    expect(mocks.changeCarePlanState).toHaveBeenCalledWith(
      tm,
      admission,
      CarePlanState.DISCHARGED,
      nurse.id,
      'Discharged to POSTNATAL',
      expect.anything(),
    );
    expect(auditActions()).toEqual(['BED_RELEASED', 'MATERNAL_DISCHARGE_AUTHORIZED']);
    expect(tm.savedOf(AuditLog)[0].details).toMatchObject({ bedNumber: 'BED-01' });
    expect(tm.savedOf(PostpartumDischargeAuthorization)[0]).toMatchObject({
      bedReleasedId: 'allocation-1',
    });
    expect(mocks.emitBedUpdated).toHaveBeenCalledWith('ward-1', 'bed-1');
  });

  it('refuses to discharge a closed admission again', async () => {
    for (const status of [AdmissionStatus.DISCHARGED, AdmissionStatus.TRANSFERRED]) {
      admission.status = status;
      await expect(
        service.authorizeMaternalDischarge(ADMISSION_ID, maternalDischarge, nurse, null, null),
      ).rejects.toMatchObject({ code: 'ADMISSION_ALREADY_DISCHARGED' });
    }
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('lets only a doctor discharge a baby, and only once', async () => {
    await expect(
      service.authorizeNewbornDischarge(NEWBORN_ID, babyDischarge, nurse, null, null),
    ).rejects.toMatchObject({ code: 'DOCTOR_AUTHORIZATION_REQUIRED' });

    await service.authorizeNewbornDischarge(NEWBORN_ID, babyDischarge, doctor, null, null);
    expect(newborns[0]).toMatchObject({
      dischargeStatus: NewbornDischargeStatus.DISCHARGED_WITH_MOTHER,
      dischargedByUserId: doctor.id,
    });
    expect(auditActions()).toContain('NEWBORN_DISCHARGE_AUTHORIZED');

    await expect(
      service.authorizeNewbornDischarge(NEWBORN_ID, babyDischarge, doctor, null, null),
    ).rejects.toMatchObject({ code: 'NEWBORN_ALREADY_DISCHARGED' });
    expect(tm.savedOf(PostpartumDischargeAuthorization)).toHaveLength(1);
  });
});
