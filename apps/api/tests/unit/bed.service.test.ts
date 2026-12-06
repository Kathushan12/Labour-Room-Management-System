import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BedStatus, UserRole } from '@lrms/shared';
import { Bed } from '../../src/database/entities/Bed.js';
import { Ward } from '../../src/database/entities/Ward.js';
import { BedStatusHistory } from '../../src/database/entities/BedStatusHistory.js';
import { BedCleaningRecord } from '../../src/database/entities/BedCleaningRecord.js';
import { BedAllocationHistory } from '../../src/database/entities/BedAllocationHistory.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import {
  completeBedCleaning,
  createBed,
  getBed,
  listBeds,
  startBedCleaning,
  updateBedMaintenance,
} from '../../src/modules/beds/bed.service.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn() },
  emitBedUpdated: vi.fn(),
  findBedById: vi.fn(),
  findBedsByWard: vi.fn(),
  findActiveAllocationForBed: vi.fn(),
  findLastCleaningRecordForBed: vi.fn(),
  findCleaningHistoryForBed: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  emitBedUpdated: mocks.emitBedUpdated,
}));
vi.mock('../../src/modules/beds/bed.repository.js', () => ({
  findBedById: mocks.findBedById,
  findBedsByWard: mocks.findBedsByWard,
  findActiveAllocationForBed: mocks.findActiveAllocationForBed,
  findLastCleaningRecordForBed: mocks.findLastCleaningRecordForBed,
  findCleaningHistoryForBed: mocks.findCleaningHistoryForBed,
}));
vi.mock('../../src/modules/beds/bed.dto.js', () => ({
  toBedDto: (bed: Bed, allocation: unknown, cleaning: unknown) => ({
    id: bed.id,
    bedNumber: bed.bedNumber,
    status: bed.status,
    allocation,
    cleaning,
  }),
  toBedCleaningRecordDto: (r: object) => ({ ...r }),
}));

const WARD_ID = 'ward-1';
const BED_ID = 'bed-1';
const admin = { id: 'admin-1', role: UserRole.ADMIN, permissions: [] } as unknown as RequestUser;
const nurse = {
  id: 'nurse-1',
  role: UserRole.NURSE_STAFF,
  permissions: [],
} as unknown as RequestUser;

let tm: FakeManager;
let ward: Ward | null;
let bed: Bed | null;
let bedCount: number;
let duplicate: Bed | null;
let allocation: BedAllocationHistory | null;
let openCleaning: BedCleaningRecord | null;
let lastRemoval: BedStatusHistory | null;

function auditActions(): string[] {
  return tm.savedOf(AuditLog).map((a) => a.action);
}

beforeEach(() => {
  vi.clearAllMocks();
  ward = makeEntity(Ward, { id: WARD_ID, name: 'Ward 18', totalPhysicalBeds: 7 });
  bed = makeEntity(Bed, {
    id: BED_ID,
    wardId: WARD_ID,
    bedNumber: 'BED-01',
    status: BedStatus.CLEANING,
  });
  bedCount = 5;
  duplicate = null;
  allocation = null;
  openCleaning = null;
  lastRemoval = null;

  tm = createFakeManager()
    .onFindOne(Ward, () => ward)
    .onFindOne(Bed, (options) =>
      (options as { where: { bedNumber?: string } }).where.bedNumber ? duplicate : bed,
    )
    .onFindOne(BedAllocationHistory, () => allocation)
    .onFindOne(BedCleaningRecord, () => openCleaning)
    .onFindOne(BedStatusHistory, () => lastRemoval)
    .onCount(Bed, () => bedCount);
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
  mocks.findActiveAllocationForBed.mockResolvedValue(null);
  mocks.findLastCleaningRecordForBed.mockResolvedValue(null);
});

describe('bed board', () => {
  it('lists each bed with its current patient allocation and last cleaning', async () => {
    mocks.findBedsByWard.mockResolvedValue([bed]);
    mocks.findActiveAllocationForBed.mockResolvedValue({ id: 'allocation-1' });
    mocks.findLastCleaningRecordForBed.mockResolvedValue({ id: 'cleaning-1' });

    const beds = await listBeds(WARD_ID, nurse);
    expect(beds).toEqual([
      expect.objectContaining({
        id: BED_ID,
        allocation: { id: 'allocation-1' },
        cleaning: { id: 'cleaning-1' },
      }),
    ]);
  });

  it('reports a bed that does not exist', async () => {
    mocks.findBedById.mockResolvedValue(null);
    await expect(getBed('missing', nurse)).rejects.toMatchObject({ code: 'BED_NOT_FOUND' });
  });
});

describe('adding a bed', () => {
  it('registers a clean, available bed with its first status entry and audit', async () => {
    const dto = await createBed(WARD_ID, { bedNumber: '  BED-06 ' }, admin, null, 'req-1');

    expect(dto).toMatchObject({
      bedNumber: 'BED-06',
      status: BedStatus.AVAILABLE,
    });
    expect(tm.savedOf(BedStatusHistory)[0]).toMatchObject({
      previousStatus: null,
      newStatus: BedStatus.AVAILABLE,
      reason: 'Initial bed registration',
    });
    expect(auditActions()).toEqual(['BED_REGISTERED']);
    expect(mocks.emitBedUpdated).toHaveBeenCalledWith(WARD_ID, expect.any(String));
  });

  it('refuses a bed number already used in the ward', async () => {
    duplicate = makeEntity(Bed, { id: 'bed-x', bedNumber: 'BED-06' });
    await expect(
      createBed(WARD_ID, { bedNumber: 'BED-06' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'DUPLICATE_BED_NUMBER' });
  });

  it('refuses more beds than the ward capacity', async () => {
    bedCount = 7;
    await expect(
      createBed(WARD_ID, { bedNumber: 'BED-08' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'WARD_CAPACITY_EXCEEDED' });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('reports a ward that does not exist', async () => {
    ward = null;
    await expect(
      createBed(WARD_ID, { bedNumber: 'BED-08' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'WARD_NOT_FOUND' });
  });
});

describe('out of service', () => {
  it('takes a free bed out of service and back, recording both', async () => {
    bed!.status = BedStatus.AVAILABLE;
    await updateBedMaintenance(
      BED_ID,
      { outOfService: true, reason: 'Broken rail' },
      admin,
      null,
      null,
    );
    expect(bed!.status).toBe(BedStatus.OUT_OF_SERVICE);
    lastRemoval = tm.savedOf(BedStatusHistory)[0];

    await updateBedMaintenance(
      BED_ID,
      { outOfService: false, reason: 'Repaired' },
      admin,
      null,
      null,
    );
    expect(bed!.status).toBe(BedStatus.AVAILABLE);
    expect(auditActions()).toEqual(['BED_MARKED_OUT_OF_SERVICE', 'BED_RETURNED_TO_SERVICE']);
    expect(tm.savedOf(BedStatusHistory)).toMatchObject([
      {
        previousStatus: BedStatus.AVAILABLE,
        newStatus: BedStatus.OUT_OF_SERVICE,
        reason: 'Broken rail',
      },
      {
        previousStatus: BedStatus.OUT_OF_SERVICE,
        newStatus: BedStatus.AVAILABLE,
        reason: 'Repaired',
      },
    ]);
  });

  it('returns a bed that still needed cleaning to cleaning, not to available', async () => {
    await updateBedMaintenance(BED_ID, { outOfService: true }, admin, null, null);
    lastRemoval = tm.savedOf(BedStatusHistory)[0];
    expect(lastRemoval.previousStatus).toBe(BedStatus.CLEANING);

    await updateBedMaintenance(BED_ID, { outOfService: false }, admin, null, null);
    expect(bed!.status).toBe(BedStatus.CLEANING);
  });

  it('refuses to repeat the current state, so the history keeps the state before removal', async () => {
    await expect(
      updateBedMaintenance(BED_ID, { outOfService: false }, admin, null, null),
    ).rejects.toMatchObject({ code: 'BED_IN_SERVICE' });

    bed!.status = BedStatus.OUT_OF_SERVICE;
    await expect(
      updateBedMaintenance(BED_ID, { outOfService: true }, admin, null, null),
    ).rejects.toMatchObject({ code: 'BED_OUT_OF_SERVICE' });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('refuses to take an occupied bed out of service', async () => {
    bed!.status = BedStatus.OCCUPIED;
    allocation = makeEntity(BedAllocationHistory, { id: 'allocation-1', bedId: BED_ID });
    await expect(
      updateBedMaintenance(BED_ID, { outOfService: true }, admin, null, null),
    ).rejects.toMatchObject({ code: 'BED_OCCUPIED_CONFLICT' });
    expect(bed!.status).toBe(BedStatus.OCCUPIED);
  });
});

describe('cleaning', () => {
  it('starts cleaning a freed bed and opens a cleaning record', async () => {
    await startBedCleaning(BED_ID, 'Turnover', nurse, null, null);

    expect(bed!.status).toBe(BedStatus.CLEANING);
    expect(tm.savedOf(BedCleaningRecord)[0]).toMatchObject({
      startedByUserId: nurse.id,
      status: 'IN_PROGRESS',
      notes: 'Turnover',
    });
    expect(auditActions()).toEqual(['BED_CLEANING_STARTED']);
  });

  it('refuses to start cleaning twice, on an occupied bed or out of service', async () => {
    openCleaning = makeEntity(BedCleaningRecord, { id: 'cleaning-1', status: 'IN_PROGRESS' });
    await expect(startBedCleaning(BED_ID, undefined, nurse, null, null)).rejects.toMatchObject({
      code: 'CLEANING_IN_PROGRESS',
    });

    openCleaning = null;
    bed!.status = BedStatus.OUT_OF_SERVICE;
    await expect(startBedCleaning(BED_ID, undefined, nurse, null, null)).rejects.toMatchObject({
      code: 'BED_OUT_OF_SERVICE',
    });

    allocation = makeEntity(BedAllocationHistory, { id: 'allocation-1', bedId: BED_ID });
    await expect(startBedCleaning(BED_ID, undefined, nurse, null, null)).rejects.toMatchObject({
      code: 'BED_OCCUPIED_CONFLICT',
    });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('closes the open cleaning record and makes the bed available', async () => {
    openCleaning = makeEntity(BedCleaningRecord, {
      id: 'cleaning-1',
      bedId: BED_ID,
      status: 'IN_PROGRESS',
      notes: 'Turnover',
    });
    await completeBedCleaning(BED_ID, 'Linen changed', nurse, null, null);

    expect(openCleaning).toMatchObject({
      status: 'COMPLETED',
      completedByUserId: nurse.id,
      notes: 'Turnover; Linen changed',
    });
    expect(bed!.status).toBe(BedStatus.AVAILABLE);
    expect(auditActions()).toEqual(['BED_CLEANING_COMPLETED']);
  });

  it('records a cleaning done in one step when none was started', async () => {
    await completeBedCleaning(BED_ID, undefined, nurse, null, null);
    expect(tm.savedOf(BedCleaningRecord)[0]).toMatchObject({
      startedByUserId: nurse.id,
      completedByUserId: nurse.id,
      status: 'COMPLETED',
      notes: 'Turnover cleaning completed',
    });
    expect(bed!.status).toBe(BedStatus.AVAILABLE);
  });

  it('refuses to mark a bed clean while it is out of service', async () => {
    bed!.status = BedStatus.OUT_OF_SERVICE;
    await expect(completeBedCleaning(BED_ID, undefined, nurse, null, null)).rejects.toMatchObject({
      code: 'BED_OUT_OF_SERVICE',
    });
    expect(bed!.status).toBe(BedStatus.OUT_OF_SERVICE);
  });

  it('refuses to mark an occupied bed clean', async () => {
    allocation = makeEntity(BedAllocationHistory, { id: 'allocation-1', bedId: BED_ID });
    await expect(completeBedCleaning(BED_ID, undefined, nurse, null, null)).rejects.toMatchObject({
      code: 'BED_OCCUPIED_CONFLICT',
    });
  });
});
