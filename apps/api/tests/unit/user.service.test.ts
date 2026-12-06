import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';
import { User } from '../../src/database/entities/User.js';
import { Role } from '../../src/database/entities/Role.js';
import { StaffProfile } from '../../src/database/entities/StaffProfile.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn() },
  disconnect: vi.fn(async () => undefined),
  removePush: vi.fn(async () => undefined),
  repo: {
    findPaginatedUsers: vi.fn(),
    findUserWithProfileById: vi.fn(),
    findStaffAssignmentHistory: vi.fn(async () => []),
    findUserTargetAuditHistory: vi.fn(async () => []),
  },
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/config/env.js', () => ({ env: { TEMP_PASSWORD_EXPIRATION_HOURS: 24 } }));
vi.mock('../../src/common/crypto/password.service.js', () => ({
  generateTemporaryPassword: () => 'Temp-Pass-123',
  hashPassword: async (value: string) => `hashed:${value}`,
}));
vi.mock('../../src/modules/users/user.repository.js', () => mocks.repo);
vi.mock('../../src/modules/users/user.dto.js', () => ({
  applyEncryptedContactNumber: (
    profile: { contactNumberEncrypted?: string | null },
    v: string | null,
  ) => {
    profile.contactNumberEncrypted = v ? `enc:${v}` : null;
  },
  decryptStaffContactNumber: (profile: { contactNumberEncrypted?: string | null }) =>
    profile.contactNumberEncrypted ? profile.contactNumberEncrypted.slice(4) : null,
  toUserListItemDto: (user: object) => ({ ...user }),
  toUserDetailDto: (user: object, assignments: unknown[], audits: unknown[]) => ({
    ...user,
    assignments,
    audits,
  }),
}));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  disconnectUserSessions: mocks.disconnect,
}));
vi.mock('../../src/modules/push/push-subscription.service.js', () => ({
  pushSubscriptionService: { removeAllForUser: mocks.removePush },
}));

import {
  createUser,
  getUserDetail,
  listUsers,
  reissueTemporaryPassword,
  updateUserProfile,
  updateUserRole,
  updateUserStatus,
} from '../../src/modules/users/user.service.js';

const ADMIN_ID = 'admin-1';
const TARGET_ID = 'user-2';
const roles = {
  [UserRole.ADMIN]: makeEntity(Role, { id: 'role-admin', name: UserRole.ADMIN }),
  [UserRole.NURSE_STAFF]: makeEntity(Role, { id: 'role-nurse', name: UserRole.NURSE_STAFF }),
  [UserRole.DOCTOR]: makeEntity(Role, { id: 'role-doctor', name: UserRole.DOCTOR }),
} as Record<string, Role>;

let tm: FakeManager;
let target: User | null;
let profile: StaffProfile | null;
let usernameTaken: User | null;
let otherActiveAdmins: number;
let revokeCalls: number;

function audits(): AuditLog[] {
  return tm.savedOf(AuditLog);
}

beforeEach(() => {
  vi.clearAllMocks();
  tm = createFakeManager();
  target = makeEntity(User, {
    id: TARGET_ID,
    username: 'nurse.silva',
    fullName: 'Nimali Silva',
    email: null,
    roleId: 'role-nurse',
    isActive: true,
    failedLoginAttempts: 3,
    lockedUntil: new Date('2026-12-06T09:00:00Z'),
  });
  profile = null;
  usernameTaken = null;
  otherActiveAdmins = 1;
  revokeCalls = 0;

  tm.onFindOne(Role, (opts) => {
    const where = (opts as { where: { name?: string; id?: string } }).where;
    if (where.name) return roles[where.name] ?? null;
    return Object.values(roles).find((r) => r.id === where.id) ?? null;
  });
  tm.onFindOne(User, () => target);
  tm.onFindOne(StaffProfile, () => profile);

  tm.createQueryBuilder.mockImplementation(() => {
    const builder = {
      where: () => builder,
      update: () => builder,
      set: () => builder,
      getOne: async () => usernameTaken,
      getCount: async () => otherActiveAdmins,
      execute: async () => {
        revokeCalls += 1;
        return { affected: 1 };
      },
    };
    return builder;
  });
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
});

describe('listUsers and getUserDetail', () => {
  it('pages the list and never reports zero pages', async () => {
    mocks.repo.findPaginatedUsers.mockResolvedValueOnce({ items: [], total: 0 });
    const result = await listUsers({ page: 1, limit: 20 } as never);
    expect(result.pagination).toEqual({ page: 1, limit: 20, total: 0, totalPages: 1 });

    mocks.repo.findPaginatedUsers.mockResolvedValueOnce({ items: [target], total: 41 });
    const second = await listUsers({ page: 2, limit: 20 } as never);
    expect(second.pagination.totalPages).toBe(3);
    expect(second.items).toHaveLength(1);
  });

  it('returns the detail with history, or USER_NOT_FOUND', async () => {
    mocks.repo.findUserWithProfileById.mockResolvedValueOnce(target);
    const detail = (await getUserDetail(TARGET_ID)) as unknown as { assignments: unknown[] };
    expect(detail.assignments).toEqual([]);
    expect(mocks.repo.findUserTargetAuditHistory).toHaveBeenCalledWith(TARGET_ID);

    mocks.repo.findUserWithProfileById.mockResolvedValueOnce(null);
    await expect(getUserDetail('missing')).rejects.toMatchObject({ code: 'USER_NOT_FOUND' });
  });
});

describe('createUser (REQ-1.6)', () => {
  const input = {
    username: 'nurse.perera',
    fullName: 'Kumari Perera',
    role: UserRole.NURSE_STAFF,
    contactNumber: '0771234567',
  };

  it('creates the account with a temporary password that must be changed', async () => {
    const result = await createUser(ADMIN_ID, input as never, '10.0.0.1', 'req-1');

    const [user] = tm.savedOf(User);
    expect(user).toMatchObject({
      username: 'nurse.perera',
      roleId: 'role-nurse',
      isActive: true,
      mustChangePassword: true,
      passwordHash: 'hashed:Temp-Pass-123',
    });
    expect(result.temporaryPassword).toBe('Temp-Pass-123');
    const expires = new Date(result.temporaryPasswordExpiresAt).getTime();
    expect(expires - Date.now()).toBeGreaterThan(23 * 3600 * 1000);
    expect(expires - Date.now()).toBeLessThanOrEqual(24 * 3600 * 1000);
  });

  it('stores the contact number encrypted, never in plain text', async () => {
    await createUser(ADMIN_ID, input as never, null, null);
    const [saved] = tm.savedOf(StaffProfile);
    expect(saved).toMatchObject({ contactNumberEncrypted: 'enc:0771234567' });
    expect(JSON.stringify(saved)).not.toContain('"0771234567"');
  });

  it('audits the creation and the credential issue without the password', async () => {
    await createUser(ADMIN_ID, input as never, null, 'req-1');
    expect(audits().map((a) => a.action)).toEqual([
      'USER_CREATED',
      'USER_INITIAL_CREDENTIAL_ISSUED',
    ]);
    expect(JSON.stringify(audits())).not.toContain('Temp-Pass-123');
  });

  it('refuses a username that is already taken, ignoring case', async () => {
    usernameTaken = makeEntity(User, { id: 'other', username: 'Nurse.Perera' });
    await expect(createUser(ADMIN_ID, input as never, null, null)).rejects.toMatchObject({
      code: 'USERNAME_ALREADY_EXISTS',
    });
    expect(tm.savedOf(User)).toHaveLength(0);
  });

  it('refuses an unknown role', async () => {
    await expect(
      createUser(ADMIN_ID, { ...input, role: 'JANITOR' } as never, null, null),
    ).rejects.toMatchObject({ code: 'INVALID_ROLE' });
  });
});

describe('updateUserProfile', () => {
  it('records only the fields that actually changed', async () => {
    profile = makeEntity(StaffProfile, { userId: TARGET_ID, staffId: 'N-01' });
    await updateUserProfile(
      ADMIN_ID,
      TARGET_ID,
      { fullName: 'Nimali Silva', email: 'nimali@example.lk', staffId: 'N-01' } as never,
      null,
      null,
    );
    expect(audits()[0].details).toMatchObject({ changedFields: ['email'] });
  });

  it('creates a missing staff profile and re-encrypts a changed contact number', async () => {
    await updateUserProfile(
      ADMIN_ID,
      TARGET_ID,
      { contactNumber: ' 0719998888 ' } as never,
      null,
      null,
    );
    const [saved] = tm.savedOf(StaffProfile);
    expect(saved).toMatchObject({ userId: TARGET_ID, contactNumberEncrypted: 'enc:0719998888' });
    expect(audits()[0].details).toMatchObject({ changedFields: ['contactNumber'] });
  });

  it('leaves an unchanged contact number alone', async () => {
    profile = makeEntity(StaffProfile, { userId: TARGET_ID, contactNumberEncrypted: 'enc:0711' });
    await updateUserProfile(ADMIN_ID, TARGET_ID, { contactNumber: '0711' } as never, null, null);
    expect(audits()[0].details).toMatchObject({ changedFields: [] });
  });

  it('throws USER_NOT_FOUND for an unknown account', async () => {
    target = null;
    await expect(
      updateUserProfile(ADMIN_ID, 'missing', { fullName: 'X' } as never, null, null),
    ).rejects.toMatchObject({ code: 'USER_NOT_FOUND' });
  });
});

describe('updateUserStatus (REQ-1.6)', () => {
  it('stops an admin deactivating their own account', async () => {
    await expect(
      updateUserStatus(ADMIN_ID, ADMIN_ID, false, null, null, null),
    ).rejects.toMatchObject({ code: 'SELF_DEACTIVATION_FORBIDDEN' });
    expect(mocks.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('deactivates, revokes sessions and push subscriptions, and disconnects', async () => {
    await updateUserStatus(ADMIN_ID, TARGET_ID, false, 'Left the ward', null, null);
    expect(target?.isActive).toBe(false);
    expect(revokeCalls).toBe(1);
    expect(mocks.removePush).toHaveBeenCalledWith(TARGET_ID, tm);
    expect(mocks.disconnect).toHaveBeenCalledWith(TARGET_ID);
    expect(audits()[0]).toMatchObject({
      action: 'USER_DEACTIVATED',
      details: expect.objectContaining({ sessionsRevoked: true, reason: 'Left the ward' }),
    });
  });

  it('reactivates without restoring sessions', async () => {
    target!.isActive = false;
    await updateUserStatus(ADMIN_ID, TARGET_ID, true, null, null, null);
    expect(target?.isActive).toBe(true);
    expect(revokeCalls).toBe(0);
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(audits()[0].action).toBe('USER_ACTIVATED');
  });

  it('protects the last active administrator', async () => {
    target!.roleId = 'role-admin';
    otherActiveAdmins = 0;
    await expect(
      updateUserStatus(ADMIN_ID, TARGET_ID, false, null, null, null),
    ).rejects.toMatchObject({ code: 'LAST_ACTIVE_ADMIN_PROTECTED' });
    expect(target?.isActive).toBe(true);
  });

  it('allows deactivating an admin while another admin remains', async () => {
    target!.roleId = 'role-admin';
    otherActiveAdmins = 1;
    await updateUserStatus(ADMIN_ID, TARGET_ID, false, null, null, null);
    expect(target?.isActive).toBe(false);
  });
});

describe('updateUserRole', () => {
  it('stops an admin changing their own role', async () => {
    await expect(
      updateUserRole(ADMIN_ID, ADMIN_ID, UserRole.NURSE_STAFF, null, null, null),
    ).rejects.toMatchObject({ code: 'SELF_ROLE_CHANGE_FORBIDDEN' });
  });

  it('changes the role, revokes sessions and audits both roles', async () => {
    await updateUserRole(ADMIN_ID, TARGET_ID, UserRole.DOCTOR, 'Wrong role at setup', null, null);
    expect(target?.roleId).toBe('role-doctor');
    expect(revokeCalls).toBe(1);
    expect(mocks.disconnect).toHaveBeenCalledWith(TARGET_ID);
    expect(audits()[0].details).toMatchObject({
      previousRole: UserRole.NURSE_STAFF,
      newRole: UserRole.DOCTOR,
    });
  });

  it('refuses a no-op change', async () => {
    await expect(
      updateUserRole(ADMIN_ID, TARGET_ID, UserRole.NURSE_STAFF, null, null, null),
    ).rejects.toMatchObject({ code: 'ROLE_UNCHANGED' });
  });

  it('refuses to demote the last active administrator', async () => {
    target!.roleId = 'role-admin';
    otherActiveAdmins = 0;
    await expect(
      updateUserRole(ADMIN_ID, TARGET_ID, UserRole.NURSE_STAFF, null, null, null),
    ).rejects.toMatchObject({ code: 'LAST_ACTIVE_ADMIN_PROTECTED' });
    expect(target?.roleId).toBe('role-admin');
  });
});

describe('reissueTemporaryPassword', () => {
  it('sends an admin to the change-password flow for their own account', async () => {
    await expect(reissueTemporaryPassword(ADMIN_ID, ADMIN_ID, null, null)).rejects.toMatchObject({
      code: 'USE_CHANGE_PASSWORD',
    });
  });

  it('refuses a deactivated account', async () => {
    target!.isActive = false;
    await expect(reissueTemporaryPassword(ADMIN_ID, TARGET_ID, null, null)).rejects.toMatchObject({
      code: 'USER_INACTIVE',
    });
  });

  it('resets the password, clears the lockout and revokes sessions', async () => {
    const result = await reissueTemporaryPassword(ADMIN_ID, TARGET_ID, null, 'req-2');
    expect(result.temporaryPassword).toBe('Temp-Pass-123');
    expect(target).toMatchObject({
      passwordHash: 'hashed:Temp-Pass-123',
      mustChangePassword: true,
      failedLoginAttempts: 0,
      lockedUntil: null,
    });
    expect(revokeCalls).toBe(1);
    expect(audits()[0].details).toMatchObject({ reissue: true, sessionsRevoked: true });
    expect(JSON.stringify(audits())).not.toContain('Temp-Pass-123');
  });
});
