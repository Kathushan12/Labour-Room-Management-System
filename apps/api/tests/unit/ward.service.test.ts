import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BedStatus, CarePlanState, UserRole } from '@lrms/shared';
import { Ward } from '../../src/database/entities/Ward.js';
import { Bed } from '../../src/database/entities/Bed.js';
import { BedAllocationHistory } from '../../src/database/entities/BedAllocationHistory.js';
import { BedCleaningRecord } from '../../src/database/entities/BedCleaningRecord.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import {
  createWard,
  getWardBedBoard,
  getWardById,
  updateWard,
} from '../../src/modules/wards/ward.service.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn(), getRepository: vi.fn() },
  findWardById: vi.fn(),
  findWardByCode: vi.fn(),
  findAllWards: vi.fn(),
  countRegisteredBedsByWard: vi.fn(),
  countActiveAllocationsByWard: vi.fn(),
  getActiveAlertsByAdmission: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/wards/ward.repository.js', () => ({
  findWardById: mocks.findWardById,
  findWardByCode: mocks.findWardByCode,
  findAllWards: mocks.findAllWards,
  countRegisteredBedsByWard: mocks.countRegisteredBedsByWard,
  countActiveAllocationsByWard: mocks.countActiveAllocationsByWard,
}));
vi.mock('../../src/modules/clinical-care/escalation-alert.service.js', () => ({
  escalationAlertService: { getActiveAlertsByAdmission: mocks.getActiveAlertsByAdmission },
}));
vi.mock('../../src/modules/wards/ward.dto.js', () => ({
  toWardDto: (ward: Ward, registeredBedsCount: number) => ({ ...ward, registeredBedsCount }),
  numberOrNull: (v: unknown) => (v == null ? null : Number(v)),
}));

const WARD_ID = 'ward-1';
const admin = { id: 'admin-1', role: UserRole.ADMIN, permissions: [] } as unknown as RequestUser;
const created = new Date('2026-12-01T00:00:00Z');

let tm: FakeManager;
let ward: Ward;
let registeredBeds: number;

function bed(n: number, over: Partial<Bed> = {}): Bed {
  return makeEntity(Bed, {
    id: `bed-${n}`,
    wardId: WARD_ID,
    bedNumber: `BED-0${n}`,
    status: BedStatus.AVAILABLE,
    createdAt: created,
    updatedAt: created,
    ...over,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  ward = makeEntity(Ward, {
    id: WARD_ID,
    code: 'W18',
    name: 'Ward 18',
    totalPhysicalBeds: 7,
    alertTimeoutSeconds: 180,
    isActive: true,
  });
  registeredBeds = 5;
  tm = createFakeManager()
    .onFindOne(Ward, () => ward)
    .onCount(Bed, () => registeredBeds);
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
  mocks.findWardById.mockResolvedValue(ward);
  mocks.countRegisteredBedsByWard.mockResolvedValue(registeredBeds);
  mocks.countActiveAllocationsByWard.mockResolvedValue(0);
  mocks.getActiveAlertsByAdmission.mockResolvedValue(new Map());
});

describe('ward settings', () => {
  it('reports a missing ward', async () => {
    mocks.findWardById.mockResolvedValue(null);
    await expect(getWardById('missing')).rejects.toMatchObject({ code: 'WARD_NOT_FOUND' });
  });

  it('refuses a duplicate ward code', async () => {
    mocks.findWardByCode.mockResolvedValue(ward);
    await expect(
      createWard({ name: 'Ward 18', code: 'W18', totalPhysicalBeds: 7 }, admin, null, null),
    ).rejects.toMatchObject({ code: 'DUPLICATE_WARD_CODE' });
  });

  it('creates an active ward and audits it', async () => {
    mocks.findWardByCode.mockResolvedValue(null);
    const dto = await createWard(
      { name: 'Ward 19', code: 'W19', totalPhysicalBeds: 4 },
      admin,
      null,
      null,
    );
    expect(dto).toMatchObject({ code: 'W19', isActive: true, registeredBedsCount: 0 });
    expect(tm.savedOf(AuditLog).map((a) => a.action)).toEqual(['WARD_CREATED']);
  });

  it('changes the alert timeout and keeps the old value in the audit', async () => {
    await updateWard(WARD_ID, { alertTimeoutSeconds: 90 }, admin, null, 'req-1');
    expect(ward.alertTimeoutSeconds).toBe(90);
    expect(tm.savedOf(AuditLog)[0].details).toMatchObject({
      alertTimeoutSeconds: 90,
      previousAlertTimeoutSeconds: 180,
    });
  });

  it('has no glucose range until the ward sets one, and can switch it off again', async () => {
    await updateWard(WARD_ID, { alertTimeoutSeconds: 90 }, admin, null, null);
    expect(ward.glucoseHighlightLowMmolL ?? null).toBeNull();
    expect(ward.glucoseHighlightHighMmolL ?? null).toBeNull();

    await updateWard(
      WARD_ID,
      { glucoseHighlightLowMmolL: 4, glucoseHighlightHighMmolL: 9.5 },
      admin,
      null,
      null,
    );
    expect(ward).toMatchObject({ glucoseHighlightLowMmolL: 4, glucoseHighlightHighMmolL: 9.5 });
    expect(tm.savedOf(AuditLog)[1].details).toMatchObject({
      glucoseHighlightMmolL: { low: 4, high: 9.5 },
      previousGlucoseHighlightMmolL: { low: null, high: null },
    });

    await updateWard(WARD_ID, { glucoseHighlightLowMmolL: null }, admin, null, null);
    expect(ward).toMatchObject({ glucoseHighlightLowMmolL: null, glucoseHighlightHighMmolL: 9.5 });
  });

  it('refuses a lower glucose limit that is not below the upper one, also when set separately', async () => {
    await expect(
      updateWard(
        WARD_ID,
        { glucoseHighlightLowMmolL: 8, glucoseHighlightHighMmolL: 8 },
        admin,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'GLUCOSE_RANGE_INVALID' });

    ward.glucoseHighlightHighMmolL = '7.0';
    await expect(
      updateWard(WARD_ID, { glucoseHighlightLowMmolL: 7.5 }, admin, null, null),
    ).rejects.toMatchObject({ code: 'GLUCOSE_RANGE_INVALID' });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('stores the observation intervals the ward sets and drops care plans left empty', async () => {
    await updateWard(
      WARD_ID,
      {
        observationIntervals: {
          [CarePlanState.NORMAL_DELIVERY]: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: 60 },
          [CarePlanState.PLANNED_CESAREAN]: {
            fetalHeartRateMinutes: null,
            maternalVitalsMinutes: null,
          },
        },
      },
      admin,
      null,
      null,
    );
    expect(ward.observationIntervals).toEqual({
      [CarePlanState.NORMAL_DELIVERY]: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: 60 },
    });
    expect(tm.savedOf(AuditLog)[0].details).toMatchObject({
      observationIntervals: ward.observationIntervals,
      previousObservationIntervals: {},
    });
  });

  it('keeps per-vital and second-stage intervals and audits the source note', async () => {
    const setting = {
      fetalHeartRateMinutes: 15,
      maternalVitalsMinutes: null,
      fetalHeartRateSecondStageMinutes: 5,
      pulseMinutes: 60,
      bloodPressureMinutes: 240,
      temperatureMinutes: 240,
    };
    await updateWard(
      WARD_ID,
      {
        observationIntervals: {
          [CarePlanState.NORMAL_DELIVERY]: setting,
          [CarePlanState.OBSERVATION_20PLUS]: {
            fetalHeartRateMinutes: null,
            maternalVitalsMinutes: null,
            pulseMinutes: 60,
          },
        },
        observationSettingsNote: 'provisional',
      },
      admin,
      null,
      null,
    );
    expect(ward.observationIntervals).toEqual({
      [CarePlanState.NORMAL_DELIVERY]: setting,
      [CarePlanState.OBSERVATION_20PLUS]: {
        fetalHeartRateMinutes: null,
        maternalVitalsMinutes: null,
        pulseMinutes: 60,
      },
    });
    expect(ward.observationSettingsNote).toBe('provisional');
    expect(tm.savedOf(AuditLog)[0].details).toMatchObject({
      observationSettingsNote: 'provisional',
      previousObservationSettingsNote: null,
    });
  });

  it('leaves the note alone when a change does not mention it', async () => {
    ward.observationSettingsNote = 'confirmed';
    await updateWard(WARD_ID, { alertTimeoutSeconds: 200 }, admin, null, null);
    expect(ward.observationSettingsNote).toBe('confirmed');
    expect(tm.savedOf(AuditLog)[0].details).not.toHaveProperty('observationSettingsNote');
  });

  it('will not shrink capacity below the beds already registered', async () => {
    await expect(
      updateWard(WARD_ID, { totalPhysicalBeds: 4 }, admin, null, null),
    ).rejects.toMatchObject({ code: 'CAPACITY_BELOW_REGISTERED_BEDS' });
    await updateWard(WARD_ID, { totalPhysicalBeds: 5 }, admin, null, null);
    expect(ward.totalPhysicalBeds).toBe(5);
  });

  it('will not close a ward that still has patients in beds', async () => {
    mocks.countActiveAllocationsByWard.mockResolvedValue(2);
    await expect(updateWard(WARD_ID, { isActive: false }, admin, null, null)).rejects.toMatchObject(
      { code: 'ACTIVE_ALLOCATIONS_EXIST' },
    );
    expect(ward.isActive).toBe(true);
  });
});

describe('bed board', () => {
  function setUpBoard(beds: Bed[], allocations: Record<string, BedAllocationHistory>) {
    mocks.dataSource.getRepository.mockImplementation((target: unknown) => {
      if (target === Bed) return { find: async () => beds };
      if (target === BedAllocationHistory) {
        return {
          findOne: async (o: { where: { bedId: string } }) => allocations[o.where.bedId] ?? null,
        };
      }
      if (target === BedCleaningRecord) return { findOne: async () => null };
      throw new Error('unexpected repository');
    });
  }

  function allocation(admissionId: string): BedAllocationHistory {
    return makeEntity(BedAllocationHistory, {
      id: `alloc-${admissionId}`,
      admissionId,
      assignedAt: created,
      assignedByUserId: 'nurse-1',
      admission: {
        admissionReferenceId: 'LR-2612-0001',
        patientId: 'patient-1',
        admittedAt: created,
        riskFlags: [
          { isActive: true, definition: { label: 'Hypertension' } },
          { isActive: false, definition: { label: 'Prior cesarean section' } },
        ],
      } as unknown as BedAllocationHistory['admission'],
    });
  }

  it('shows out of service first, then occupied, cleaning and available, with counts', async () => {
    setUpBoard(
      [
        bed(1, { status: BedStatus.OUT_OF_SERVICE }),
        bed(2),
        bed(3, { status: BedStatus.CLEANING }),
        bed(4, { status: BedStatus.CLEANING }),
        bed(5),
      ],
      { 'bed-2': allocation('admission-1') },
    );

    const board = await getWardBedBoard(WARD_ID, admin);
    expect(board.beds.map((b) => b.status)).toEqual([
      BedStatus.OUT_OF_SERVICE,
      BedStatus.OCCUPIED,
      BedStatus.CLEANING,
      BedStatus.CLEANING,
      BedStatus.AVAILABLE,
    ]);
    expect(board).toMatchObject({
      registeredBedsCount: 5,
      functioningBedsCount: 4,
      outOfServiceBedsCount: 1,
      occupiedBedsCount: 1,
      cleaningBedsCount: 2,
      availableBedsCount: 1,
    });
  });

  it('names an occupied bed by Ref ID only, with its active risk flags', async () => {
    setUpBoard([bed(2)], { 'bed-2': allocation('admission-1') });
    const board = await getWardBedBoard(WARD_ID, admin);
    expect(board.beds[0].currentAllocation).toMatchObject({
      admissionReferenceId: 'LR-2612-0001',
      patientDisplayName: 'LR-2612-0001',
      riskFlags: ['Hypertension'],
      assignedByUserName: 'Staff',
    });
    expect(board.beds[0].status).toBe(BedStatus.OCCUPIED);
  });

  it('puts the open doctor alert on the bed of that patient', async () => {
    setUpBoard([bed(2), bed(5)], { 'bed-2': allocation('admission-1') });
    const alert = { escalationId: 'esc-1' };
    mocks.getActiveAlertsByAdmission.mockResolvedValue(new Map([['admission-1', alert]]));

    const board = await getWardBedBoard(WARD_ID, admin);
    expect(mocks.getActiveAlertsByAdmission).toHaveBeenCalledWith(['admission-1']);
    expect(board.beds.map((b) => b.activeAlert)).toEqual([alert, null]);
  });
});
