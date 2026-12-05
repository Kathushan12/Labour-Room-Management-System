import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';
import {
  asDataSource,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));

import { Admission, AuditLog, EmergencyOverride } from '../../src/database/entities/index.js';
import { EmergencyOverrideService } from '../../src/modules/clinical-care/emergency-override.service.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';

const ADMISSION_ID = 'admission-1';

function actor(role: UserRole, id = 'doctor-1'): RequestUser {
  return {
    id,
    username: id,
    fullName: 'Test ' + id,
    role,
    sessionId: 'session-1',
    email: null,
    staffRegistrationId: null,
    staffId: null,
  } as RequestUser;
}

let tm: FakeManager;
let service: EmergencyOverrideService;
let existingActive: EmergencyOverride | null;
let admission: Admission | null;
let stored: EmergencyOverride | null;

/** Mirrors the stored row the service reads back, with the timestamps the database adds. */
function readBack(): EmergencyOverride {
  const saved = tm.savedOf(EmergencyOverride).at(-1) ?? stored;
  if (!saved) throw new Error('nothing saved');
  return Object.assign(saved, { createdAt: saved.createdAt ?? new Date() });
}

beforeEach(() => {
  vi.clearAllMocks();
  existingActive = null;
  admission = makeEntity(Admission, { id: ADMISSION_ID });
  stored = null;

  tm = createFakeManager()
    .onFindOne(Admission, () => admission)
    .onFindOne(EmergencyOverride, () => stored);
  tm.findOneOrFail.mockImplementation(async () => readBack());
  tm.createQueryBuilder.mockImplementation(() => {
    const qb = {
      where: () => qb,
      andWhere: () => qb,
      getOne: async () => existingActive,
    };
    return qb;
  });
  service = new EmergencyOverrideService(asDataSource(createFakeDataSource(tm)));
});

describe('EmergencyOverrideService.requestEmergencyOverride (REQ-1.8)', () => {
  const payload = { reason: 'Primary doctor in theatre, mother bleeding heavily' };

  it.each([UserRole.NURSE_STAFF, UserRole.ADMIN])('refuses %s', async (role) => {
    await expect(
      service.requestEmergencyOverride(ADMISSION_ID, payload, actor(role, 'user-x')),
    ).rejects.toMatchObject({ code: 'ROLE_NOT_AUTHORIZED' });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('refuses an unknown admission', async () => {
    admission = null;
    await expect(
      service.requestEmergencyOverride(ADMISSION_ID, payload, actor(UserRole.DOCTOR)),
    ).rejects.toThrow(/not found/i);
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('grants a doctor 60 minutes by default and writes an audit entry with the reason', async () => {
    const before = Date.now();
    const dto = await service.requestEmergencyOverride(
      ADMISSION_ID,
      payload,
      actor(UserRole.DOCTOR),
      '10.0.0.5',
    );

    const [saved] = tm.savedOf(EmergencyOverride);
    expect(saved.staffId).toBe('doctor-1');
    expect(saved.overrideDurationMinutes).toBe(60);
    const minutes = (saved.expiresAt!.getTime() - saved.grantedAt.getTime()) / 60000;
    expect(minutes).toBe(60);
    expect(saved.grantedAt.getTime()).toBeGreaterThanOrEqual(before);

    const [audit] = tm.savedOf(AuditLog);
    expect(audit).toMatchObject({
      userId: 'doctor-1',
      action: 'EMERGENCY_OVERRIDE_GRANTED',
      ipAddress: '10.0.0.5',
      details: expect.objectContaining({ admissionId: ADMISSION_ID, reason: payload.reason }),
    });
    expect(dto.isActive).toBe(true);
  });

  it('uses the requested duration', async () => {
    await service.requestEmergencyOverride(
      ADMISSION_ID,
      { ...payload, overrideDurationMinutes: 30 },
      actor(UserRole.DOCTOR),
    );
    const [saved] = tm.savedOf(EmergencyOverride);
    expect((saved.expiresAt!.getTime() - saved.grantedAt.getTime()) / 60000).toBe(30);
  });

  it('returns the doctor’s active override instead of creating a second one', async () => {
    const now = new Date();
    existingActive = makeEntity(EmergencyOverride, {
      id: 'override-1',
      admissionId: ADMISSION_ID,
      staffId: 'doctor-1',
      reason: 'earlier reason',
      grantedAt: now,
      expiresAt: new Date(now.getTime() + 30 * 60000),
      revokedAt: null,
      createdAt: now,
    });
    const dto = await service.requestEmergencyOverride(
      ADMISSION_ID,
      payload,
      actor(UserRole.DOCTOR),
    );
    expect(dto.id).toBe('override-1');
    expect(tm.save).not.toHaveBeenCalled();
  });
});

describe('EmergencyOverrideService.revokeEmergencyOverride', () => {
  function activeOverride(): EmergencyOverride {
    const now = new Date();
    return makeEntity(EmergencyOverride, {
      id: 'override-1',
      admissionId: ADMISSION_ID,
      staffId: 'doctor-1',
      reason: 'reason',
      grantedAt: now,
      expiresAt: new Date(now.getTime() + 60 * 60000),
      revokedAt: null,
      createdAt: now,
    });
  }

  it('revokes and audits an active override', async () => {
    stored = activeOverride();
    const dto = await service.revokeEmergencyOverride('override-1', actor(UserRole.DOCTOR, 'dr-2'));
    expect(stored.revokedAt).toBeInstanceOf(Date);
    expect(stored.revokedByUserId).toBe('dr-2');
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({ action: 'EMERGENCY_OVERRIDE_REVOKED' });
    expect(dto.isActive).toBe(false);
  });

  it('leaves an already revoked override unchanged', async () => {
    stored = Object.assign(activeOverride(), { revokedAt: new Date(), revokedByUserId: 'dr-1' });
    await service.revokeEmergencyOverride('override-1', actor(UserRole.DOCTOR, 'dr-2'));
    expect(tm.save).not.toHaveBeenCalled();
    expect(stored.revokedByUserId).toBe('dr-1');
  });

  it('refuses an unknown override', async () => {
    await expect(
      service.revokeEmergencyOverride('missing', actor(UserRole.DOCTOR)),
    ).rejects.toThrow(/not found/i);
  });
});
