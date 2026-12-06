import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HandoverStatus, UserRole } from '@lrms/shared';
import { ShiftHandover } from '../../src/database/entities/ShiftHandover.js';
import { Shift } from '../../src/database/entities/Shift.js';
import { User } from '../../src/database/entities/User.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';

const mocks = vi.hoisted(() => ({ getRepository: vi.fn() }));
vi.mock('../../src/config/database.js', () => ({
  AppDataSource: { getRepository: mocks.getRepository },
}));

import { ShiftHandoverService } from '../../src/modules/shifts/shift-handover.service.js';

const outgoing = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;
const incoming = { id: 'nurse-2', role: UserRole.NURSE_STAFF } as unknown as RequestUser;

let shift: object | null;
let users: Record<string, object>;
let handover: ShiftHandover | null;
let saved: object[];

function stamp<T extends object>(row: T): T {
  return Object.assign(row, {
    createdAt: new Date('2026-12-06T02:30:00Z'),
    updatedAt: new Date('2026-12-06T02:30:00Z'),
  });
}

beforeEach(() => {
  saved = [];
  shift = { id: 'shift-1' };
  users = {
    'nurse-2': {
      id: 'nurse-2',
      username: 'nurse.silva',
      fullName: 'Nimali Silva',
      isActive: true,
      role: { name: UserRole.NURSE_STAFF },
    },
    'nurse-1': { id: 'nurse-1', isActive: true, role: { name: UserRole.NURSE_STAFF } },
    'admin-1': { id: 'admin-1', isActive: true, role: { name: UserRole.ADMIN } },
    'nurse-off': { id: 'nurse-off', isActive: false, role: { name: UserRole.NURSE_STAFF } },
  };
  handover = null;
  mocks.getRepository.mockImplementation((target: unknown) => {
    if (target === Shift) return { findOne: async () => shift };
    if (target === User)
      return {
        findOne: async ({ where }: { where: { id: string } }) => users[where.id] ?? null,
      };
    const make = target === AuditLog ? () => new AuditLog() : () => new ShiftHandover();
    return {
      create: (data: object) => Object.assign(make(), data),
      save: async (row: { id?: string }) => {
        row.id ??= `gen-${saved.length + 1}`;
        saved.push(stamp(row));
        return row;
      },
      findOne: async () => handover,
      findOneOrFail: async ({ where }: { where: { id: string } }) =>
        saved.find((r) => (r as { id: string }).id === where.id),
    };
  });
});

const service = new ShiftHandoverService();

describe('createHandover', () => {
  it('records a pending handover to the incoming nurse and audits it', async () => {
    const dto = await service.createHandover(
      'shift-1',
      { incomingUserId: 'nurse-2', handoverNotes: 'Bed 3 on oxytocin' },
      outgoing,
      null,
      'r1',
    );
    expect(dto).toMatchObject({
      outgoingUserId: 'nurse-1',
      incomingUserId: 'nurse-2',
      status: HandoverStatus.PENDING,
    });
    expect(saved.find((r) => r instanceof AuditLog)).toMatchObject({
      action: 'SHIFT_HANDOVER_CREATED',
    });
  });

  it('refuses handing over to yourself, an inactive user or an administrator', async () => {
    const tryTo = (incomingUserId: string) =>
      service.createHandover(
        'shift-1',
        { incomingUserId, handoverNotes: 'x' },
        outgoing,
        null,
        null,
      );
    await expect(tryTo('nurse-1')).rejects.toMatchObject({ code: 'HANDOVER_TO_SELF' });
    await expect(tryTo('nurse-off')).rejects.toMatchObject({ code: 'INCOMING_STAFF_INACTIVE' });
    await expect(tryTo('admin-1')).rejects.toMatchObject({ code: 'INVALID_INCOMING_ROLE' });
    await expect(tryTo('ghost')).rejects.toMatchObject({ code: 'USER_NOT_FOUND' });
    shift = null;
    await expect(tryTo('nurse-2')).rejects.toMatchObject({ code: 'SHIFT_NOT_FOUND' });
    expect(saved).toHaveLength(0);
  });
});

describe('acknowledgeHandover', () => {
  beforeEach(() => {
    handover = stamp(
      Object.assign(new ShiftHandover(), {
        id: 'ho-1',
        shiftId: 'shift-1',
        outgoingUserId: 'nurse-1',
        incomingUserId: 'nurse-2',
        status: HandoverStatus.PENDING,
        acknowledgedAt: null,
      }),
    );
  });

  it('only the incoming staff member can acknowledge', async () => {
    await expect(
      service.acknowledgeHandover('shift-1', 'ho-1', {}, outgoing, null, null),
    ).rejects.toMatchObject({ code: 'NOT_HANDOVER_RECIPIENT' });

    const dto = await service.acknowledgeHandover(
      'shift-1',
      'ho-1',
      { acknowledgementNotes: 'Received' },
      incoming,
      null,
      null,
    );
    expect(dto.status).toBe(HandoverStatus.ACKNOWLEDGED);
    expect(dto.acknowledgementNotes).toBe('Received');
    expect(dto.acknowledgedAt).toMatch(/Z$/);
  });

  it('cannot be acknowledged twice or when missing', async () => {
    handover!.status = HandoverStatus.ACKNOWLEDGED;
    await expect(
      service.acknowledgeHandover('shift-1', 'ho-1', {}, incoming, null, null),
    ).rejects.toMatchObject({ code: 'ALREADY_ACKNOWLEDGED' });
    handover = null;
    await expect(
      service.acknowledgeHandover('shift-1', 'ho-1', {}, incoming, null, null),
    ).rejects.toMatchObject({ code: 'HANDOVER_NOT_FOUND' });
  });
});
