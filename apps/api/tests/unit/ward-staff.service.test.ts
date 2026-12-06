import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationProcessingStatus, NotificationType, UserRole } from '@lrms/shared';
import { Ward } from '../../src/database/entities/Ward.js';
import { User } from '../../src/database/entities/User.js';
import { StaffWardAssignment } from '../../src/database/entities/StaffWardAssignment.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import { NotificationOutbox } from '../../src/database/entities/NotificationOutbox.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import {
  asEntityManager,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn(), getRepository: vi.fn() },
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/ward-staff/ward-staff.dto.js', () => ({
  serializeStaffWardAssignment: (row: object) => ({ ...row }),
}));

import { WardStaffService } from '../../src/modules/ward-staff/ward-staff.service.js';
import { OutboxService } from '../../src/modules/realtime/outbox.service.js';

const WARD_ID = 'ward-18';
const admin = { id: 'admin-1', role: UserRole.ADMIN } as unknown as RequestUser;

let tm: FakeManager;
let service: WardStaffService;
let ward: Ward | null;
let user: User | null;
let existing: StaffWardAssignment | null;
let otherWards: StaffWardAssignment[];
let listQuery: { andWhere: ReturnType<typeof vi.fn> };

beforeEach(() => {
  vi.clearAllMocks();
  tm = createFakeManager();
  service = new WardStaffService();
  ward = makeEntity(Ward, { id: WARD_ID, name: 'Ward 18', code: 'W18', isActive: true });
  user = makeEntity(User, {
    id: 'nurse-2',
    isActive: true,
    role: { name: UserRole.NURSE_STAFF } as never,
  });
  existing = null;
  otherWards = [];

  const qb = {
    leftJoinAndSelect: () => qb,
    where: () => qb,
    orderBy: () => qb,
    andWhere: vi.fn(() => qb),
    getMany: async () => [makeEntity(StaffWardAssignment, { id: 'swa-1' })],
  };
  listQuery = qb;
  mocks.dataSource.getRepository.mockImplementation((target: unknown) => {
    if (target === Ward) return { findOne: async () => ward };
    if (target === User) return { findOne: async () => user };
    return { createQueryBuilder: () => qb };
  });
  tm.onFindOne(StaffWardAssignment, (opts) => {
    const where = (opts as { where: { id?: string } }).where;
    if (where.id) return tm.savedOf(StaffWardAssignment).find((a) => a.id === where.id) ?? existing;
    return existing;
  });
  tm.onFind(StaffWardAssignment, () => otherWards);
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
});

describe('listWardStaff (REQ-4.3)', () => {
  it('filters to active accounts only when asked', async () => {
    await service.listWardStaff(WARD_ID);
    expect(listQuery.andWhere).not.toHaveBeenCalled();
    const rows = await service.listWardStaff(WARD_ID, true);
    expect(listQuery.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('user.isActive = true'),
    );
    expect(rows).toHaveLength(1);
  });
});

describe('assignStaffToWard', () => {
  it('adds a nurse to the ward roster and audits it', async () => {
    const result = await service.assignStaffToWard(
      WARD_ID,
      { userId: 'nurse-2', notes: 'Night team' },
      admin,
      null,
      'r1',
    );
    expect(result).toMatchObject({
      userId: 'nurse-2',
      wardId: WARD_ID,
      isActive: true,
      assignedByUserId: 'admin-1',
    });
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({
      action: 'WARD_STAFF_ASSIGNED',
      details: expect.objectContaining({ wardCode: 'W18' }),
    });
  });

  it('ends an assignment to another ward first', async () => {
    const prior = makeEntity(StaffWardAssignment, { id: 'swa-old', isActive: true });
    otherWards = [prior];
    await service.assignStaffToWard(WARD_ID, { userId: 'nurse-2' }, admin, null, null);
    expect(prior).toMatchObject({
      isActive: false,
      endedByUserId: 'admin-1',
      notes: 'Transferred to ward Ward 18',
    });
    expect(prior.endedAt).toBeInstanceOf(Date);
  });

  it('refuses a duplicate, an inactive ward, a deactivated user or an admin', async () => {
    existing = makeEntity(StaffWardAssignment, { isActive: true, endedAt: null });
    await expect(
      service.assignStaffToWard(WARD_ID, { userId: 'nurse-2' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'STAFF_ALREADY_ASSIGNED_TO_WARD' });
    existing = null;

    user!.role = { name: UserRole.ADMIN } as never;
    await expect(
      service.assignStaffToWard(WARD_ID, { userId: 'nurse-2' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'INVALID_ROLE_FOR_WARD' });

    user!.isActive = false;
    await expect(
      service.assignStaffToWard(WARD_ID, { userId: 'nurse-2' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'USER_INACTIVE' });

    ward!.isActive = false;
    await expect(
      service.assignStaffToWard(WARD_ID, { userId: 'nurse-2' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'WARD_INACTIVE' });

    ward = null;
    await expect(
      service.assignStaffToWard(WARD_ID, { userId: 'nurse-2' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'WARD_NOT_FOUND' });
    expect(tm.save).not.toHaveBeenCalled();
  });
});

describe('endStaffWardAssignment', () => {
  it('ends the assignment and keeps earlier notes', async () => {
    existing = makeEntity(StaffWardAssignment, {
      id: 'swa-1',
      userId: 'nurse-2',
      isActive: true,
      endedAt: null,
      notes: 'Night team',
    });
    await service.endStaffWardAssignment(
      WARD_ID,
      'swa-1',
      { notes: 'Rotated out' },
      admin,
      null,
      null,
    );
    expect(existing).toMatchObject({ isActive: false, notes: 'Night team | Rotated out' });
    expect(tm.savedOf(AuditLog)[0].action).toBe('WARD_STAFF_REMOVED');
  });

  it('refuses one that is missing or already ended', async () => {
    await expect(
      service.endStaffWardAssignment(WARD_ID, 'nope', {}, admin, null, null),
    ).rejects.toMatchObject({ code: 'ASSIGNMENT_NOT_FOUND' });

    existing = makeEntity(StaffWardAssignment, { id: 'swa-1', isActive: false });
    await expect(
      service.endStaffWardAssignment(WARD_ID, 'swa-1', {}, admin, null, null),
    ).rejects.toMatchObject({ code: 'ASSIGNMENT_ALREADY_ENDED' });
  });
});

describe('OutboxService.recordEvent', () => {
  it('stores a pending event in the caller transaction with a unique key', async () => {
    const saved: object[] = [];
    const manager = createFakeManager();
    (manager as unknown as { getRepository: unknown }).getRepository = () => ({
      create: (data: object) => Object.assign(new NotificationOutbox(), data),
      save: async (row: { id?: string }) => {
        row.id = `out-${saved.length + 1}`;
        saved.push(row);
        return row;
      },
    });
    const outbox = new OutboxService();
    const options = {
      eventType: NotificationType.EMERGENCY_RESPONSE_INITIATED,
      aggregateType: 'EmergencyResponse',
      aggregateId: 'er-1',
      payload: { priority: 'EMERGENCY' },
    };

    const first = await outbox.recordEvent(asEntityManager(manager), options);
    const second = await outbox.recordEvent(asEntityManager(manager), options);

    expect(first).toMatchObject({
      processingStatus: NotificationProcessingStatus.PENDING,
      attemptCount: 0,
      admissionId: null,
      eventPayload: { priority: 'EMERGENCY' },
    });
    expect(first.idempotencyKey).toMatch(/^EMERGENCY_RESPONSE_INITIATED:er-1:/);
    expect(first.idempotencyKey).not.toBe(second.idempotencyKey);

    const keyed = await outbox.recordEvent(asEntityManager(manager), {
      ...options,
      idempotencyKey: 'fixed-key',
    });
    expect(keyed.idempotencyKey).toBe('fixed-key');
  });
});
