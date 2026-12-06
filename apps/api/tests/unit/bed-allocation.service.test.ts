import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionStatus,
  BedCleaningStatus,
  BedFunctioningStatus,
  BedOccupancyStatus,
  UserRole,
} from '@lrms/shared';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  findAllocation: vi.fn(),
  assertCanAccessAdmission: vi.fn(async () => undefined),
  emitBedUpdated: vi.fn(),
}));
vi.mock('../../src/config/database.js', () => ({
  AppDataSource: {
    transaction: mocks.transaction,
    getRepository: () => ({ findOne: mocks.findAllocation }),
  },
}));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  assertCanAccessAdmission: mocks.assertCanAccessAdmission,
}));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  emitBedUpdated: mocks.emitBedUpdated,
}));

import {
  Admission,
  AuditLog,
  Bed,
  BedAllocationHistory,
} from '../../src/database/entities/index.js';
import {
  allocateBed,
  releaseBed,
  transferBed,
} from '../../src/modules/bed-allocations/bed-allocation.service.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';

const nurse = {
  id: 'nurse-1',
  username: 'nurse1',
  fullName: 'Nurse One',
  role: UserRole.NURSE_STAFF,
  sessionId: 's',
  email: null,
  staffRegistrationId: null,
  staffId: null,
} as RequestUser;

let tm: FakeManager;
let bed: Bed;
let admission: Admission;
let activeForAdmission: BedAllocationHistory | null;
let activeForBed: BedAllocationHistory | null;

beforeEach(() => {
  vi.clearAllMocks();
  bed = makeEntity(Bed, {
    id: 'bed-1',
    bedNumber: 'B-03',
    wardId: 'ward-18',
    functioningStatus: BedFunctioningStatus.FUNCTIONING,
    cleaningStatus: BedCleaningStatus.CLEAN,
    occupancyStatus: BedOccupancyStatus.AVAILABLE,
  });
  admission = makeEntity(Admission, {
    id: 'admission-1',
    admissionReferenceId: 'ADM-2026-0001',
    wardId: 'ward-18',
    status: AdmissionStatus.ADMITTED,
  });
  activeForAdmission = null;
  activeForBed = null;

  tm = createFakeManager()
    .onFindOne(Bed, () => bed)
    .onFindOne(Admission, () => admission)
    .onFindOne(BedAllocationHistory, (options) => {
      const where = (options as { where: { admissionId?: string; bedId?: string } }).where;
      return where.admissionId ? activeForAdmission : activeForBed;
    });
  const save = tm.save.getMockImplementation()!;
  tm.save.mockImplementation(async (first: unknown, second?: unknown) => {
    const saved = (await save(first, second)) as { createdAt?: Date };
    saved.createdAt ??= new Date();
    return saved;
  });
  mocks.transaction.mockImplementation(async (work: (m: FakeManager) => Promise<unknown>) =>
    work(tm),
  );
});

const allocate = () => allocateBed('admission-1', 'bed-1', nurse, '10.0.0.5', 'req-1');

describe('allocateBed', () => {
  it('allocates a clean, free bed, marks it occupied and writes an audit entry', async () => {
    const dto = await allocate();

    expect(dto).toMatchObject({ bedNumber: 'B-03', admissionReferenceId: 'ADM-2026-0001' });
    expect(tm.savedOf(BedAllocationHistory)[0]).toMatchObject({
      bedId: 'bed-1',
      admissionId: 'admission-1',
      assignedByUserId: 'nurse-1',
    });
    expect(bed.occupancyStatus).toBe(BedOccupancyStatus.OCCUPIED);
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({
      action: 'BED_ALLOCATED',
      ipAddress: '10.0.0.5',
    });
    expect(mocks.emitBedUpdated).toHaveBeenCalledWith('ward-18', 'bed-1');
  });

  it('checks patient access before touching the bed', async () => {
    mocks.assertCanAccessAdmission.mockRejectedValueOnce(new Error('denied'));
    await expect(allocate()).rejects.toThrow('denied');
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the bed is not clean',
      () => (bed.cleaningStatus = BedCleaningStatus.CLEANING_REQUIRED),
      'BED_NOT_CLEAN',
    ],
    [
      'the bed is out of service',
      () => (bed.functioningStatus = BedFunctioningStatus.OUT_OF_SERVICE),
      'BED_OUT_OF_SERVICE',
    ],
    [
      'the bed already has a patient',
      () => (activeForBed = makeEntity(BedAllocationHistory, { id: 'a-2' })),
      'BED_ALREADY_OCCUPIED',
    ],
    [
      'the patient already has a bed',
      () => (activeForAdmission = makeEntity(BedAllocationHistory, { id: 'a-3' })),
      'ACTIVE_ALLOCATION_EXISTS',
    ],
    ['the bed is in another ward', () => (bed.wardId = 'ward-07'), 'WARD_MISMATCH'],
    [
      'the patient is discharged',
      () => (admission.status = AdmissionStatus.DISCHARGED),
      'ADMISSION_NOT_ACTIVE',
    ],
  ])('refuses when %s', async (_label, arrange, code) => {
    arrange();
    await expect(allocate()).rejects.toMatchObject({ code });
    expect(tm.savedOf(BedAllocationHistory)).toHaveLength(0);
    expect(mocks.emitBedUpdated).not.toHaveBeenCalled();
  });

  it('reports a bed taken at the same moment by another user as a conflict', async () => {
    mocks.transaction.mockRejectedValueOnce({
      code: '23505',
      constraint: 'idx_one_active_allocation_per_bed',
    });
    await expect(allocate()).rejects.toMatchObject({ code: 'BED_CONCURRENT_ALLOCATION_CONFLICT' });
  });
});

describe('moving and releasing a patient', () => {
  let target: Bed;
  let current: BedAllocationHistory;

  beforeEach(() => {
    bed.occupancyStatus = BedOccupancyStatus.OCCUPIED;
    target = makeEntity(Bed, {
      id: 'bed-2',
      bedNumber: 'B-04',
      wardId: 'ward-18',
      functioningStatus: BedFunctioningStatus.FUNCTIONING,
      cleaningStatus: BedCleaningStatus.CLEAN,
      occupancyStatus: BedOccupancyStatus.AVAILABLE,
    });
    current = makeEntity(BedAllocationHistory, {
      id: 'allocation-1',
      bedId: 'bed-1',
      admissionId: 'admission-1',
      assignedByUserId: 'nurse-1',
      assignedAt: new Date(),
      releasedAt: null,
      createdAt: new Date(),
      bed,
      admission,
    });
    mocks.findAllocation.mockResolvedValue(current);
    tm.onFindOne(Bed, (options) =>
      (options as { where: { id: string } }).where.id === 'bed-2' ? target : bed,
    ).onFindOne(BedAllocationHistory, (options) => {
      const where = (options as { where: { id?: string; bedId?: string } }).where;
      if (where.id) return current.releasedAt ? null : current;
      return where.bedId === 'bed-2' ? activeForBed : null;
    });
  });

  const transfer = () =>
    transferBed('allocation-1', 'bed-2', nurse, null, 'req-2', 'Closer to theatre');

  it('moves the patient and sends the old bed for cleaning', async () => {
    const dto = await transfer();

    expect(dto).toMatchObject({ bedId: 'bed-2', admissionId: 'admission-1' });
    expect(current.releasedAt).toBeInstanceOf(Date);
    expect(current.releaseReason).toBe('Closer to theatre');
    expect(bed).toMatchObject({
      occupancyStatus: BedOccupancyStatus.AVAILABLE,
      cleaningStatus: BedCleaningStatus.CLEANING_REQUIRED,
    });
    expect(target.occupancyStatus).toBe(BedOccupancyStatus.OCCUPIED);
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({ action: 'BED_TRANSFERRED' });
    expect(mocks.assertCanAccessAdmission).toHaveBeenCalledWith(
      nurse,
      'admission-1',
      null,
      'req-2',
      'BED_TRANSFER',
    );
  });

  it.each([
    [
      'is not clean',
      () => (target.cleaningStatus = BedCleaningStatus.IN_PROGRESS),
      'BED_NOT_CLEAN',
    ],
    [
      'is out of service',
      () => (target.functioningStatus = BedFunctioningStatus.OUT_OF_SERVICE),
      'BED_OUT_OF_SERVICE',
    ],
    [
      'already has a patient',
      () => (activeForBed = makeEntity(BedAllocationHistory, { id: 'a-9' })),
      'BED_ALREADY_OCCUPIED',
    ],
    ['is in another ward', () => (target.wardId = 'ward-07'), 'WARD_MISMATCH'],
  ])(
    'refuses a destination bed that %s and leaves the patient where they are',
    async (_l, arrange, code) => {
      arrange();
      await expect(transfer()).rejects.toMatchObject({ code });
      expect(current.releasedAt).toBeNull();
      expect(bed.occupancyStatus).toBe(BedOccupancyStatus.OCCUPIED);
    },
  );

  it('refuses a move to the same bed', async () => {
    await expect(transferBed('allocation-1', 'bed-1', nurse, null, null)).rejects.toMatchObject({
      code: 'IDENTICAL_BED_TRANSFER',
    });
  });

  it('releases the bed for cleaning with an audit entry', async () => {
    const dto = await releaseBed('allocation-1', nurse, null, 'req-3');

    expect(dto.releasedAt).not.toBeNull();
    expect(current.releaseReason).toBe('BED_RELEASED');
    expect(bed).toMatchObject({
      occupancyStatus: BedOccupancyStatus.AVAILABLE,
      cleaningStatus: BedCleaningStatus.CLEANING_REQUIRED,
    });
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({ action: 'BED_RELEASED' });
    expect(mocks.emitBedUpdated).toHaveBeenCalledWith('ward-18', 'bed-1');
  });

  it('refuses to release an allocation that is already closed', async () => {
    current.releasedAt = new Date();
    await expect(releaseBed('allocation-1', nurse, null, null)).rejects.toMatchObject({
      code: 'ALLOCATION_NOT_FOUND',
    });
  });
});
