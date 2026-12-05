import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionCategory,
  AdmissionStatus,
  BedCleaningStatus,
  BedFunctioningStatus,
  BedOccupancyStatus,
  CarePlanState,
  CreateTriageRequest,
  Permission,
  RiskFlagKey,
  StaffAssignmentRole,
  UserRole,
} from '@lrms/shared';
import {
  Admission,
  AdmissionRiskFlag,
  Bed,
  BedAllocationHistory,
  PatientStaffAssignment,
  RiskFlagDefinition,
  User,
  Ward,
} from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { performRapidTriage } from '../../src/modules/admissions/admission.service.js';
import { createTriageSchema } from '../../src/modules/admissions/admission.schemas.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: {
    transaction: vi.fn(),
    getRepository: vi.fn(),
    manager: {} as unknown,
  },
  emitBedUpdated: vi.fn(),
  findPatientByNicBlindIndex: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  emitBedUpdated: mocks.emitBedUpdated,
}));
vi.mock('../../src/common/crypto/blind-index.service.js', () => ({
  blindIndexService: { computeBlindIndex: () => 'nic-blind-index' },
}));
vi.mock('../../src/modules/patients/patient.repository.js', () => ({
  findPatientByNicBlindIndex: mocks.findPatientByNicBlindIndex,
}));
vi.mock('../../src/modules/patients/patient.dto.js', () => ({
  applyEncryptedPatientPii: vi.fn(),
}));
vi.mock('../../src/modules/admissions/admission.repository.js', () => ({
  findActiveRiskFlagDefinitions: vi.fn(),
  findPaginatedAdmissions: vi.fn(),
}));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  assertCanAccessAdmission: vi.fn(),
}));
vi.mock('../../src/modules/admissions/admission.dto.js', () => ({
  toAdmissionDto: (a: Admission) => ({
    id: a.id,
    admissionReferenceId: a.admissionReferenceId,
    wardId: a.wardId,
    gestationWeeks: a.gestationWeeks,
  }),
  toAdmissionSummaryDto: vi.fn(),
}));

const WARD_ID = '11111111-1111-4111-8111-111111111111';
const BED_ID = '22222222-2222-4222-8222-222222222222';
const DOCTOR_ID = '33333333-3333-4333-8333-333333333333';

const nurse = {
  id: 'nurse-1',
  role: UserRole.NURSE_STAFF,
  permissions: [Permission.ADMISSIONS_ENTER_PII],
} as RequestUser;

function triageInput(overrides: Partial<CreateTriageRequest> = {}): CreateTriageRequest {
  return {
    admissionCategory: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 38,
    bedId: BED_ID,
    attendingDoctorId: DOCTOR_ID,
    riskFlagKeys: [],
    noListedRiskFlagsConfirmed: true,
    ...overrides,
  };
}

interface WardState {
  bed: Bed | null;
  openAllocations: number;
  wardActive: boolean;
  doctor: User | null;
  sequenceValue: number;
  freeBeds: Array<Pick<Bed, 'id' | 'bedNumber'>>;
}

let tm: FakeManager;
let state: WardState;

function freeBed(): Bed {
  return makeEntity(Bed, {
    id: BED_ID,
    wardId: WARD_ID,
    bedNumber: 'LR-03',
    functioningStatus: BedFunctioningStatus.FUNCTIONING,
    occupancyStatus: BedOccupancyStatus.AVAILABLE,
    cleaningStatus: BedCleaningStatus.CLEAN,
  });
}

function freeBedsQueryBuilder() {
  const qb = {
    where: () => qb,
    andWhere: () => qb,
    orderBy: () => qb,
    getMany: async () => state.freeBeds,
  };
  return qb;
}

beforeEach(() => {
  vi.clearAllMocks();
  state = {
    bed: freeBed(),
    openAllocations: 0,
    wardActive: true,
    doctor: makeEntity(User, {
      id: DOCTOR_ID,
      isActive: true,
      role: { name: UserRole.DOCTOR } as User['role'],
    }),
    sequenceValue: 7,
    freeBeds: [{ id: 'bed-5', bedNumber: 'LR-05' }],
  };

  tm = createFakeManager()
    .onFindOne(Bed, () => state.bed)
    .onFindOne(Ward, () => (state.wardActive ? { id: WARD_ID, isActive: true } : null))
    .onFindOne(User, () => state.doctor)
    .onFindOne(Admission, () => tm.savedOf(Admission)[0] ?? null)
    .onCount(BedAllocationHistory, () => state.openAllocations)
    .onFind(RiskFlagDefinition, (options) => {
      const keys = (options as { where: { key: { value: RiskFlagKey[] } } }).where.key.value;
      return keys
        .filter((key) => key !== RiskFlagKey.OTHER)
        .map((key) => makeEntity(RiskFlagDefinition, { id: `def-${key}`, key, isActive: true }));
    });
  tm.query.mockImplementation(async (sql: string) =>
    sql.includes('nextval') ? [{ seq_val: String(state.sequenceValue) }] : [],
  );
  tm.createQueryBuilder.mockImplementation(freeBedsQueryBuilder);

  mocks.dataSource.manager = tm;
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
  mocks.dataSource.getRepository.mockReturnValue({
    findOneOrFail: async () => state.bed,
  });
  mocks.findPatientByNicBlindIndex.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Admission reference ID', () => {
  it('is LR-YYMM-NNNN built from the admission month and the database sequence', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T04:30:00Z'));

    const result = await performRapidTriage(nurse, triageInput(), null, null);

    expect(result.admission.admissionReferenceId).toBe('LR-2612-0007');
    expect(result.admission.admissionReferenceId).toMatch(/^LR-\d{4}-\d{4}$/);
    expect(tm.query).toHaveBeenCalledWith(
      expect.stringContaining('seq_admission_reference_number'),
    );
  });

  it('pads the sequence number to four digits', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-15T08:00:00Z'));
    state.sequenceValue = 42;

    const result = await performRapidTriage(nurse, triageInput(), null, null);

    expect(result.admission.admissionReferenceId).toBe('LR-2701-0042');
  });

  it('grows past four digits once the sequence passes 9999', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-05T04:30:00Z'));
    state.sequenceValue = 10000;

    const result = await performRapidTriage(nurse, triageInput(), null, null);

    // SRS REQ-3.1 differs: confirm (NNNN is fixed at four digits; the sequence never resets)
    expect(result.admission.admissionReferenceId).toBe('LR-2612-10000');
  });

  it('takes the month from UTC, not Asia/Colombo time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 1 Dec 2026 00:30 in Colombo is still 30 Nov in UTC.
    vi.setSystemTime(new Date('2026-11-30T19:00:00Z'));

    const result = await performRapidTriage(nurse, triageInput(), null, null);

    expect(result.admission.admissionReferenceId).toBe('LR-2611-0007');
  });

  it('fails when the database sequence returns no usable number', async () => {
    state.sequenceValue = 0;

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toThrow(
      /sequential admission reference number/,
    );
  });
});

describe('Gestation limits (triage request schema)', () => {
  const base = {
    admissionCategory: AdmissionCategory.NORMAL_DELIVERY,
    bedId: BED_ID,
    attendingDoctorId: DOCTOR_ID,
    noListedRiskFlagsConfirmed: true,
  };

  it.each([20, 30, 44])('accepts %i weeks', (weeks) => {
    expect(createTriageSchema.safeParse({ ...base, gestationWeeks: weeks }).success).toBe(true);
  });

  it.each([19, 45, 0, -1])('rejects %i weeks as outside 20 to 44', (weeks) => {
    const result = createTriageSchema.safeParse({ ...base, gestationWeeks: weeks });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe('Gestation must be between 20 and 44 weeks');
  });

  it('rejects a fractional number of weeks', () => {
    const result = createTriageSchema.safeParse({ ...base, gestationWeeks: 38.5 });

    expect(result.success).toBe(false);
    expect(result.error?.issues[0].message).toBe('Gestation must be a whole number of weeks');
  });

  it('rejects gestation sent as a string instead of a number', () => {
    expect(createTriageSchema.safeParse({ ...base, gestationWeeks: '38' }).success).toBe(false);
  });

  it('stores the gestation weeks given in the request on the admission', async () => {
    await performRapidTriage(nurse, triageInput({ gestationWeeks: 41 }), null, null);

    expect(tm.savedOf(Admission)[0].gestationWeeks).toBe(41);
  });
});

describe('Required triage fields (triage request schema)', () => {
  const complete = {
    admissionCategory: AdmissionCategory.PLANNED_CESAREAN,
    gestationWeeks: 37,
    bedId: BED_ID,
    attendingDoctorId: DOCTOR_ID,
  };

  it('accepts a request with only care pathway, gestation, bed and attending doctor', () => {
    expect(createTriageSchema.safeParse(complete).success).toBe(true);
  });

  it.each(['admissionCategory', 'gestationWeeks', 'bedId', 'attendingDoctorId'] as const)(
    'rejects a request without %s',
    (field) => {
      const payload: Record<string, unknown> = { ...complete };
      delete payload[field];
      const result = createTriageSchema.safeParse(payload);

      expect(result.success).toBe(false);
      expect(result.error?.issues.map((i) => i.path[0])).toContain(field);
    },
  );

  it('rejects an unknown care pathway', () => {
    const result = createTriageSchema.safeParse({ ...complete, admissionCategory: 'HOME_BIRTH' });

    expect(result.success).toBe(false);
  });

  it('rejects a bed or doctor id that is not a UUID', () => {
    expect(createTriageSchema.safeParse({ ...complete, bedId: 'bed-3' }).success).toBe(false);
    expect(createTriageSchema.safeParse({ ...complete, attendingDoctorId: 'dr' }).success).toBe(
      false,
    );
  });

  it('rejects fields that are not part of the triage form', () => {
    expect(createTriageSchema.safeParse({ ...complete, wardName: 'Ward 5' }).success).toBe(false);
  });

  it('treats name, NIC and phone as optional', () => {
    const result = createTriageSchema.safeParse({
      ...complete,
      optionalPii: { fullName: null, nic: '', contactPhone: undefined },
    });

    expect(result.success).toBe(true);
  });

  it('accepts OTHER as a risk flag key', () => {
    // SRS REQ-3.4 differs: confirm (SRS lists only the four named flags or NONE)
    const result = createTriageSchema.safeParse({ ...complete, riskFlagKeys: [RiskFlagKey.OTHER] });

    expect(result.success).toBe(true);
  });

  it('requires either a risk flag or confirmation that none apply', async () => {
    const input = triageInput({ riskFlagKeys: [], noListedRiskFlagsConfirmed: false });

    await expect(performRapidTriage(nurse, input, null, null)).rejects.toMatchObject({
      code: 'RISK_ASSESSMENT_REQUIRED',
    });
    expect(mocks.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects selecting risk flags while also confirming none apply', async () => {
    const input = triageInput({
      riskFlagKeys: [RiskFlagKey.HYPERTENSION],
      noListedRiskFlagsConfirmed: true,
    });

    await expect(performRapidTriage(nurse, input, null, null)).rejects.toMatchObject({
      code: 'CONFLICTING_RISK_ASSESSMENT',
    });
  });

  it('rejects the same risk flag selected twice', async () => {
    const input = triageInput({
      riskFlagKeys: [RiskFlagKey.HYPERTENSION, RiskFlagKey.HYPERTENSION],
      noListedRiskFlagsConfirmed: false,
    });

    await expect(performRapidTriage(nurse, input, null, null)).rejects.toMatchObject({
      code: 'DUPLICATE_RISK_FLAG',
    });
  });

  it('rejects a risk flag with no active definition', async () => {
    const input = triageInput({
      riskFlagKeys: [RiskFlagKey.HYPERTENSION, RiskFlagKey.OTHER],
      noListedRiskFlagsConfirmed: false,
    });

    await expect(performRapidTriage(nurse, input, null, null)).rejects.toMatchObject({
      code: 'INVALID_RISK_FLAG',
    });
  });

  it('records each selected risk flag on the admission', async () => {
    const input = triageInput({
      riskFlagKeys: [RiskFlagKey.HYPERTENSION, RiskFlagKey.PRIOR_CESAREAN],
      noListedRiskFlagsConfirmed: false,
    });

    await performRapidTriage(nurse, input, null, null);

    expect(tm.savedOf(AdmissionRiskFlag).map((f) => f.riskFlagDefinitionId)).toEqual([
      'def-HYPERTENSION',
      'def-PRIOR_CESAREAN',
    ]);
  });

  it('rejects an attending doctor who is not an active doctor', async () => {
    state.doctor = makeEntity(User, {
      id: DOCTOR_ID,
      isActive: false,
      role: { name: UserRole.DOCTOR } as User['role'],
    });

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toMatchObject({
      code: 'INVALID_ATTENDING_DOCTOR',
    });
  });

  it('rejects a nurse account as the attending doctor', async () => {
    state.doctor = makeEntity(User, {
      id: DOCTOR_ID,
      isActive: true,
      role: { name: UserRole.NURSE_STAFF } as User['role'],
    });

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toMatchObject({
      code: 'INVALID_ATTENDING_DOCTOR',
    });
  });

  it('refuses patient name, NIC or phone from a user without the PII permission', async () => {
    const actor = { ...nurse, permissions: [] } as RequestUser;
    const input = triageInput({ optionalPii: { fullName: 'Nadeesha Perera' } });

    await expect(performRapidTriage(actor, input, null, null)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
  });
});

describe('Bed allocation during admission', () => {
  it('locks the bed row and marks the bed occupied in the same transaction', async () => {
    await performRapidTriage(nurse, triageInput(), null, null);

    expect(tm.findOne).toHaveBeenCalledWith(
      Bed,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(state.bed?.occupancyStatus).toBe(BedOccupancyStatus.OCCUPIED);
    expect(tm.savedOf(BedAllocationHistory)).toHaveLength(1);
    expect(mocks.dataSource.transaction).toHaveBeenCalledTimes(1);
  });

  it('admits with the care plan that matches the care pathway', async () => {
    const input = triageInput({ admissionCategory: AdmissionCategory.OBSERVATION_20PLUS });

    await performRapidTriage(nurse, input, null, null);

    const admission = tm.savedOf(Admission)[0];
    expect(admission.status).toBe(AdmissionStatus.ADMITTED);
    expect(admission.currentCarePlan).toBe(CarePlanState.OBSERVATION_20PLUS);
  });

  it('assigns the attending doctor and the admitting nurse to the patient', async () => {
    await performRapidTriage(nurse, triageInput(), null, null);

    const roles = tm.savedOf(PatientStaffAssignment).map((a) => [a.assignmentRole, a.staffId]);
    expect(roles).toEqual([
      [StaffAssignmentRole.ATTENDING_DOCTOR, DOCTOR_ID],
      [StaffAssignmentRole.PRIMARY_NURSE, nurse.id],
    ]);
  });

  it('tells open ward boards about the bed after a successful admission', async () => {
    await performRapidTriage(nurse, triageInput(), null, null);

    expect(mocks.emitBedUpdated).toHaveBeenCalledWith(WARD_ID, BED_ID);
  });

  it.each([
    ['already occupied', { occupancyStatus: BedOccupancyStatus.OCCUPIED }],
    ['waiting for cleaning', { occupancyStatus: BedOccupancyStatus.CLEANING }],
    ['not yet cleaned', { cleaningStatus: BedCleaningStatus.CLEANING_REQUIRED }],
    ['out of service', { functioningStatus: BedFunctioningStatus.OUT_OF_SERVICE }],
  ])('rejects a bed that is %s and lists the free beds', async (_label, bedState) => {
    Object.assign(state.bed!, bedState);

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toMatchObject({
      code: 'BED_UNAVAILABLE',
      statusCode: 409,
      details: { bedId: BED_ID, availableBeds: [{ id: 'bed-5', bedNumber: 'LR-05' }] },
    });
    expect(tm.savedOf(Admission)).toHaveLength(0);
    expect(mocks.emitBedUpdated).not.toHaveBeenCalled();
  });

  it('rejects a bed that still has an unreleased allocation, even if marked available', async () => {
    state.openAllocations = 1;

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toMatchObject({
      code: 'BED_UNAVAILABLE',
    });
    expect(tm.savedOf(Admission)).toHaveLength(0);
  });

  it('turns a concurrent double booking caught by the database into a bed-unavailable error', async () => {
    mocks.dataSource.transaction.mockRejectedValueOnce(
      Object.assign(new Error('duplicate key'), {
        code: '23505',
        constraint: 'idx_one_active_allocation_per_bed',
      }),
    );

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toMatchObject({
      code: 'BED_UNAVAILABLE',
      details: { availableBeds: [{ id: 'bed-5', bedNumber: 'LR-05' }] },
    });
    expect(mocks.emitBedUpdated).not.toHaveBeenCalled();
  });

  it('rejects a bed that does not exist', async () => {
    state.bed = null;

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toMatchObject({
      code: 'BED_NOT_FOUND',
    });
  });

  it('rejects a bed in an inactive ward', async () => {
    state.wardActive = false;

    await expect(performRapidTriage(nurse, triageInput(), null, null)).rejects.toMatchObject({
      code: 'WARD_INACTIVE',
    });
  });

  it('rejects a second admission for a patient whose NIC already has an active admission', async () => {
    mocks.findPatientByNicBlindIndex.mockResolvedValue({ patient: { id: 'patient-9' } });
    mocks.dataSource.getRepository.mockReturnValue({
      save: vi.fn(),
      create: (data: object) => data,
      count: async () => 1,
    });
    const input = triageInput({ optionalPii: { nic: '199012345678' } });

    await expect(performRapidTriage(nurse, input, null, null)).rejects.toMatchObject({
      code: 'DUPLICATE_ACTIVE_ADMISSION',
    });
    expect(mocks.dataSource.transaction).not.toHaveBeenCalled();
  });
});
