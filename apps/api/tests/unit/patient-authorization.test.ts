import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';
import {
  asEntityManager,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const auditRepo = vi.hoisted(() => ({
  create: vi.fn((data: object) => data),
  save: vi.fn(async (data: object) => data),
}));
vi.mock('../../src/config/database.js', () => ({
  AppDataSource: { getRepository: () => auditRepo, manager: {} },
}));

import {
  Admission,
  EmergencyOverride,
  PatientStaffAssignment,
} from '../../src/database/entities/index.js';
import { assertCanAccessAdmission } from '../../src/modules/admissions/patient-authorization.service.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';

const ADMISSION_ID = 'admission-1';

function actor(role: UserRole): RequestUser {
  return {
    id: 'user-1',
    username: 'user1',
    fullName: 'User One',
    role,
    sessionId: 's',
    email: null,
    staffRegistrationId: null,
    staffId: null,
  } as RequestUser;
}

let tm: FakeManager;
let counts: { assignments: number; overrides: number };

beforeEach(() => {
  vi.clearAllMocks();
  counts = { assignments: 0, overrides: 0 };
  tm = createFakeManager().onFindOne(Admission, () => makeEntity(Admission, { id: ADMISSION_ID }));
  tm.createQueryBuilder.mockImplementation((target: unknown) => {
    const qb = {
      where: () => qb,
      andWhere: () => qb,
      getCount: async () =>
        target === PatientStaffAssignment
          ? counts.assignments
          : target === EmergencyOverride
            ? counts.overrides
            : 0,
    };
    return qb;
  });
});

const check = (role: UserRole) =>
  assertCanAccessAdmission(
    actor(role),
    ADMISSION_ID,
    '10.0.0.5',
    'req-1',
    'TEST',
    asEntityManager(tm),
  );

describe('assertCanAccessAdmission', () => {
  it('refuses administrators and records the refusal', async () => {
    await expect(check(UserRole.ADMIN)).rejects.toMatchObject({ code: 'PATIENT_ACCESS_DENIED' });
    expect(auditRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'PATIENT_ACCESS_DENIED', entityId: ADMISSION_ID }),
    );
  });

  it.each([UserRole.DOCTOR, UserRole.NURSE_STAFF])('lets an assigned %s in', async (role) => {
    counts.assignments = 1;
    await expect(check(role)).resolves.toMatchObject({ id: ADMISSION_ID });
    expect(auditRepo.save).not.toHaveBeenCalled();
  });

  it('lets a clinician with an active emergency override in', async () => {
    counts.overrides = 1;
    await expect(check(UserRole.DOCTOR)).resolves.toMatchObject({ id: ADMISSION_ID });
  });

  it('refuses an unassigned clinician without an override and records the refusal', async () => {
    await expect(check(UserRole.DOCTOR)).rejects.toMatchObject({
      code: 'PATIENT_ACCESS_DENIED',
    });
    expect(auditRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ reason: 'TEST:UNASSIGNED_CLINICIAN' }),
      }),
    );
  });

  it('reports a missing admission as not found', async () => {
    tm.onFindOne(Admission, () => null);
    await expect(check(UserRole.DOCTOR)).rejects.toMatchObject({ code: 'ADMISSION_NOT_FOUND' });
  });
});
