import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FindOperator } from 'typeorm';
import {
  ShiftStaffAssignmentStatus,
  ShiftStatus,
  ShiftType,
  StaffOnDutyStatus,
  UserRole,
} from '@lrms/shared';
import { Shift } from '../../src/database/entities/Shift.js';
import { ShiftStaffAssignment } from '../../src/database/entities/ShiftStaffAssignment.js';
import { StaffWardAssignment } from '../../src/database/entities/StaffWardAssignment.js';
import { PatientStaffAssignment } from '../../src/database/entities/PatientStaffAssignment.js';
import { Ward } from '../../src/database/entities/Ward.js';
import { User } from '../../src/database/entities/User.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { ShiftService } from '../../src/modules/shifts/shift.service.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn(), getRepository: vi.fn() },
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/shifts/shift.dto.js', () => {
  const copy = (row: object) => ({ ...row });
  return {
    serializeShift: copy,
    serializeShiftWithStaff: copy,
    serializeShiftStaffAssignment: copy,
  };
});

const WARD_ID = 'ward-1';
const SHIFT_ID = 'shift-1';
const NURSE_ID = 'nurse-2';
const admin = { id: 'admin-1', role: UserRole.ADMIN, permissions: [] } as unknown as RequestUser;

let service: ShiftService;
let tm: FakeManager;
let ward: Ward | null;
let shift: Shift | null;
let staff: User | null;
let wardAssignment: StaffWardAssignment | null;
let activeAssignment: ShiftStaffAssignment | null;
let overlapping: ShiftStaffAssignment | null;
let saved: object[];
let assignmentQuery: unknown;

function repository(target: unknown) {
  return {
    findOne: vi.fn(async () => (target === Ward ? ward : shift)),
    create: vi.fn((data: object) =>
      Object.assign(Object.create((target as typeof Shift).prototype), data),
    ),
    save: vi.fn(async (row: { id?: string }) => {
      if (!row.id) row.id = `generated-${saved.length + 1}`;
      saved.push(row);
      return row;
    }),
  };
}

function audits(): string[] {
  return saved.filter((r) => r instanceof AuditLog).map((r) => (r as AuditLog).action);
}

beforeEach(() => {
  vi.clearAllMocks();
  saved = [];
  ward = makeEntity(Ward, { id: WARD_ID, isActive: true });
  shift = makeEntity(Shift, {
    id: SHIFT_ID,
    wardId: WARD_ID,
    status: ShiftStatus.SCHEDULED,
    startsAt: new Date('2026-12-06T02:30:00Z'),
    endsAt: new Date('2026-12-06T08:30:00Z'),
  });
  staff = makeEntity(User, {
    id: NURSE_ID,
    isActive: true,
    role: { name: UserRole.NURSE_STAFF } as User['role'],
  });
  wardAssignment = makeEntity(StaffWardAssignment, {
    id: 'swa-1',
    userId: NURSE_ID,
    wardId: WARD_ID,
    isActive: true,
    endedAt: null,
  });
  activeAssignment = null;
  overlapping = null;

  tm = createFakeManager()
    .onFindOne(Shift, () => shift)
    .onFindOne(User, () => staff)
    .onFindOne(StaffWardAssignment, () => wardAssignment)
    .onFindOne(ShiftStaffAssignment, (options) => {
      const where = (options as { where: Record<string, unknown> }).where;
      if (where.id) return tm.savedOf(ShiftStaffAssignment).at(-1) ?? null;
      assignmentQuery = where;
      return activeAssignment;
    });
  tm.createQueryBuilder.mockImplementation(() => {
    const qb = {
      innerJoin: () => qb,
      where: () => qb,
      andWhere: () => qb,
      getOne: async () => overlapping,
    };
    return qb;
  });
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
  mocks.dataSource.getRepository.mockImplementation(repository);
  service = new ShiftService();
});

describe('scheduling a shift', () => {
  const input = {
    shiftType: ShiftType.MORNING,
    name: 'Morning',
    startsAt: '2026-12-06T02:30:00Z',
    endsAt: '2026-12-06T08:30:00Z',
  };

  it('creates a scheduled shift and audits it', async () => {
    const dto = await service.createShift(WARD_ID, input as never, admin, null, null);
    expect(dto).toMatchObject({ status: ShiftStatus.SCHEDULED, createdByUserId: admin.id });
    expect(audits()).toEqual(['SHIFT_CREATED']);
  });

  it('refuses an end time that is not after the start', async () => {
    await expect(
      service.createShift(
        WARD_ID,
        { ...input, endsAt: input.startsAt } as never,
        admin,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_SHIFT_WINDOW' });
  });

  it('refuses a missing or inactive ward', async () => {
    ward!.isActive = false;
    await expect(
      service.createShift(WARD_ID, input as never, admin, null, null),
    ).rejects.toMatchObject({ code: 'WARD_INACTIVE' });
    ward = null;
    await expect(
      service.createShift(WARD_ID, input as never, admin, null, null),
    ).rejects.toMatchObject({ code: 'WARD_NOT_FOUND' });
  });

  it('does not reopen a completed or cancelled shift', async () => {
    shift!.status = ShiftStatus.COMPLETED;
    await expect(
      service.updateShift(
        WARD_ID,
        SHIFT_ID,
        { status: ShiftStatus.IN_PROGRESS },
        admin,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'SHIFT_ALREADY_COMPLETED' });
    shift!.status = ShiftStatus.CANCELLED;
    await expect(
      service.updateShift(WARD_ID, SHIFT_ID, { status: ShiftStatus.SCHEDULED }, admin, null, null),
    ).rejects.toMatchObject({ code: 'SHIFT_ALREADY_CANCELLED' });
  });
});

describe('assigning staff to a shift', () => {
  const assign = () =>
    service.assignStaffToShift(WARD_ID, SHIFT_ID, { userId: NURSE_ID } as never, admin, null, null);

  it('assigns an active ward clinician with their role', async () => {
    await assign();
    expect(tm.savedOf(ShiftStaffAssignment)[0]).toMatchObject({
      shiftId: SHIFT_ID,
      userId: NURSE_ID,
      roleInShift: UserRole.NURSE_STAFF,
      status: ShiftStaffAssignmentStatus.ASSIGNED,
    });
    expect(tm.savedOf(AuditLog).map((a) => a.action)).toEqual(['SHIFT_STAFF_ASSIGNED']);
  });

  it('only looks at active assignments when checking for a duplicate', async () => {
    await assign();
    expect((assignmentQuery as { status: unknown }).status).toBeInstanceOf(FindOperator);
    activeAssignment = makeEntity(ShiftStaffAssignment, { id: 'ssa-1' });
    await expect(assign()).rejects.toMatchObject({ code: 'STAFF_ALREADY_ASSIGNED_TO_SHIFT' });
  });

  it('refuses an overlapping shift for the same person', async () => {
    overlapping = makeEntity(ShiftStaffAssignment, { id: 'ssa-other' });
    await expect(assign()).rejects.toMatchObject({ code: 'OVERLAPPING_SHIFT_CONFLICT' });
  });

  it('refuses staff who are not on the ward roster or are deactivated', async () => {
    wardAssignment = null;
    await expect(assign()).rejects.toMatchObject({ code: 'STAFF_NOT_ASSIGNED_TO_WARD' });
    staff!.isActive = false;
    await expect(assign()).rejects.toMatchObject({ code: 'USER_INACTIVE' });
  });

  it('refuses a completed or cancelled shift', async () => {
    shift!.status = ShiftStatus.CANCELLED;
    await expect(assign()).rejects.toMatchObject({ code: 'SHIFT_NOT_SCHEDULABLE' });
  });

  it('cancels an assignment once, with the reason', async () => {
    const row = makeEntity(ShiftStaffAssignment, {
      id: 'ssa-1',
      shiftId: SHIFT_ID,
      userId: NURSE_ID,
      status: ShiftStaffAssignmentStatus.ASSIGNED,
      shift: { wardId: WARD_ID } as Shift,
    });
    tm.onFindOne(ShiftStaffAssignment, () => row);
    const cancel = () =>
      service.cancelShiftStaffAssignment(
        WARD_ID,
        SHIFT_ID,
        'ssa-1',
        { cancellationReason: 'Sick leave' },
        admin,
        null,
        null,
      );
    await cancel();
    expect(row).toMatchObject({
      status: ShiftStaffAssignmentStatus.CANCELLED,
      cancelledByUserId: admin.id,
      cancellationReason: 'Sick leave',
    });
    await expect(cancel()).rejects.toMatchObject({ code: 'ASSIGNMENT_ALREADY_CANCELLED' });
  });
});

describe('who is on duty', () => {
  const now = new Date('2026-12-06T04:00:00Z');

  function onDutySetup(assignments: Array<{ shift: Partial<Shift> }>) {
    mocks.dataSource.getRepository.mockImplementation((target: unknown) => {
      const qb = {
        innerJoinAndSelect: () => qb,
        where: () => qb,
        andWhere: () => qb,
        orderBy: () => qb,
        getMany: async () =>
          target === StaffWardAssignment
            ? [
                {
                  user: {
                    id: NURSE_ID,
                    fullName: 'Sister Test',
                    username: 'nurse.test',
                    role: { name: UserRole.NURSE_STAFF },
                  },
                },
              ]
            : assignments,
        getCount: async () => (target === PatientStaffAssignment ? 3 : 0),
      };
      return { createQueryBuilder: () => qb };
    });
  }

  const shiftAt = (start: string, end: string, status = ShiftStatus.SCHEDULED) => ({
    shift: {
      id: `shift-${start}`,
      name: 'Shift',
      shiftType: ShiftType.MORNING,
      status,
      startsAt: new Date(start),
      endsAt: new Date(end),
    },
  });

  it('marks staff on a shift covering now as on duty, with their patient count', async () => {
    onDutySetup([shiftAt('2026-12-06T02:30:00Z', '2026-12-06T08:30:00Z')]);
    const [entry] = await service.getOnDutyStaff(WARD_ID, now);
    expect(entry).toMatchObject({
      userId: NURSE_ID,
      dutyStatus: StaffOnDutyStatus.ON_DUTY,
      activePatientCount: 3,
    });
  });

  it('shows the next shift for staff not on duty yet, and leaves out staff with none', async () => {
    onDutySetup([shiftAt('2026-12-06T08:30:00Z', '2026-12-06T14:30:00Z')]);
    expect((await service.getOnDutyStaff(WARD_ID, now))[0].dutyStatus).toBe(
      StaffOnDutyStatus.SCHEDULED,
    );

    onDutySetup([shiftAt('2026-12-05T20:30:00Z', '2026-12-06T02:30:00Z', ShiftStatus.COMPLETED)]);
    expect(await service.getOnDutyStaff(WARD_ID, now)).toEqual([]);
  });
});
