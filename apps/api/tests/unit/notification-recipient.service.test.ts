import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataSource } from 'typeorm';
import { NotificationPriority, NotificationType, UserRole } from '@lrms/shared';
import {
  Admission,
  EmergencyOverride,
  PatientStaffAssignment,
  Shift,
  StaffWardAssignment,
  User,
} from '../../src/database/entities/index.js';

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));

import { NotificationRecipientService } from '../../src/modules/realtime/notification-recipient.service.js';

const users: Record<string, { role: UserRole; isActive: boolean }> = {
  'doc-1': { role: UserRole.DOCTOR, isActive: true },
  'nurse-1': { role: UserRole.NURSE_STAFF, isActive: true },
  'nurse-2': { role: UserRole.NURSE_STAFF, isActive: true },
  'doc-old': { role: UserRole.DOCTOR, isActive: false },
  'doc-override': { role: UserRole.DOCTOR, isActive: true },
  'admin-1': { role: UserRole.ADMIN, isActive: true },
};

let assignments: { staffId: string; unassignedAt: Date | null }[];
let overrides: { staffId: string }[];
let wardStaff: { userId: string; endedAt: Date | null }[];
let onShift: { userId: string }[];
let shiftQueryFails: boolean;

function builder(result: () => Promise<unknown>) {
  const qb: Record<string, unknown> = {};
  for (const name of ['where', 'andWhere', 'select', 'innerJoin', 'innerJoinAndSelect']) {
    qb[name] = (..._args: unknown[]) => qb;
  }
  qb.getMany = result;
  qb.getRawMany = result;
  return qb;
}

function dataSource(): DataSource {
  let candidateIds: string[] = [];
  return {
    getRepository: (target: unknown) => {
      if (target === PatientStaffAssignment) return { find: async () => assignments };
      if (target === StaffWardAssignment) return { find: async () => wardStaff };
      if (target === Admission) return { findOne: async () => ({ wardId: 'ward-18' }) };
      if (target === EmergencyOverride)
        return { createQueryBuilder: () => builder(async () => overrides) };
      if (target === Shift) {
        return {
          createQueryBuilder: () =>
            builder(async () => {
              if (shiftQueryFails) throw new Error('db down');
              return onShift;
            }),
        };
      }
      if (target === User) {
        const qb = builder(async () =>
          candidateIds
            .filter((id) => users[id]?.isActive)
            .map((id) => ({ id, role: { name: users[id].role } })),
        );
        qb.where = (_sql: string, params: { ids: string[] }) => {
          candidateIds = params.ids;
          return qb;
        };
        return { createQueryBuilder: () => qb };
      }
      throw new Error('unexpected repository');
    },
  } as unknown as DataSource;
}

let service: NotificationRecipientService;

beforeEach(() => {
  assignments = [
    { staffId: 'doc-1', unassignedAt: null },
    { staffId: 'nurse-1', unassignedAt: null },
    { staffId: 'nurse-2', unassignedAt: new Date() },
    { staffId: 'doc-old', unassignedAt: null },
  ];
  overrides = [{ staffId: 'doc-override' }];
  wardStaff = [
    { userId: 'nurse-2', endedAt: null },
    { userId: 'admin-1', endedAt: null },
  ];
  onShift = [{ userId: 'nurse-2' }];
  shiftQueryFails = false;
  service = new NotificationRecipientService(dataSource());
});

const base = { eventType: NotificationType.CARE_PLAN_APPROVED, admissionId: 'adm-1' };

describe('resolveRecipients', () => {
  it('a routine patient alert goes to the active care team and emergency-access doctors', async () => {
    const ids = await service.resolveRecipients({
      ...base,
      priority: NotificationPriority.ROUTINE,
    });
    expect(ids.sort()).toEqual(['doc-1', 'doc-override', 'nurse-1']);
  });

  it('an urgent patient alert also reaches clinicians on duty in the ward', async () => {
    const ids = await service.resolveRecipients({
      ...base,
      priority: NotificationPriority.EMERGENCY,
    });
    expect(ids).toContain('nurse-2');
  });

  it('never sends patient alerts to an administrator, even when named', async () => {
    onShift = [{ userId: 'admin-1' }];
    const ids = await service.resolveRecipients({
      ...base,
      priority: NotificationPriority.URGENT,
      explicitRecipientUserId: 'admin-1',
    });
    expect(ids).not.toContain('admin-1');
    expect(ids).not.toContain('doc-old');
  });

  it('a ward announcement goes to on-duty ward staff', async () => {
    const ids = await service.resolveRecipients({
      eventType: NotificationType.CARE_PLAN_APPROVED,
      priority: NotificationPriority.ROUTINE,
      wardId: 'ward-18',
    });
    expect(ids).toEqual(['nurse-2']);
  });

  it('returns nobody when nobody is linked', async () => {
    assignments = [];
    overrides = [];
    const ids = await service.resolveRecipients({
      ...base,
      priority: NotificationPriority.ROUTINE,
    });
    expect(ids).toEqual([]);
  });
});

describe('resolveOnDutyWardStaff', () => {
  it('falls back to all ward staff when no shift is in progress', async () => {
    onShift = [];
    expect((await service.resolveOnDutyWardStaff('ward-18')).sort()).toEqual([
      'admin-1',
      'nurse-2',
    ]);
  });

  it('skips ended ward assignments', async () => {
    wardStaff = [{ userId: 'nurse-2', endedAt: new Date() }];
    expect(await service.resolveOnDutyWardStaff('ward-18')).toEqual([]);
  });

  it('returns an empty list instead of failing the alert when the lookup fails', async () => {
    shiftQueryFails = true;
    expect(await service.resolveOnDutyWardStaff('ward-18')).toEqual([]);
  });
});
