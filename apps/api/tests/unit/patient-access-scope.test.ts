import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';
import type { EntityManager, SelectQueryBuilder } from 'typeorm';

const auditRepo = vi.hoisted(() => ({
  create: vi.fn((data: object) => data),
  save: vi.fn(async (data: object) => data),
}));
vi.mock('../../src/config/database.js', () => ({
  AppDataSource: { getRepository: () => auditRepo, manager: {} },
}));

import {
  applyAdmissionVisibilityScope,
  assertCanAccessPatient,
  patientAuthorizationService,
} from '../../src/modules/admissions/patient-authorization.service.js';
import type { Admission } from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';

function actor(role: UserRole | string): RequestUser {
  return { id: 'user-1', role } as unknown as RequestUser;
}

function scopeBuilder() {
  const qb = { andWhere: vi.fn(), where: vi.fn(), getCount: vi.fn(async () => 0) };
  qb.where.mockReturnValue(qb);
  qb.andWhere.mockReturnValue(qb);
  return qb;
}

function manager(options: { patient?: object | null; admission?: object | null; count?: number }) {
  const qb = scopeBuilder();
  qb.getCount.mockResolvedValue(options.count ?? 0);
  const findOne = vi.fn(async (entity: { name: string }) =>
    entity.name === 'Patient' ? options.patient : options.admission,
  );
  return { qb, findOne, em: { findOne, createQueryBuilder: () => qb } };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Admission visibility scope', () => {
  it('leaves the admin register unscoped', () => {
    const qb = scopeBuilder();
    applyAdmissionVisibilityScope(
      qb as unknown as SelectQueryBuilder<Admission>,
      actor(UserRole.ADMIN),
    );
    expect(qb.andWhere).not.toHaveBeenCalled();
  });

  it.each([UserRole.DOCTOR, UserRole.NURSE_STAFF])(
    'limits a %s to assigned admissions or an active override',
    (role) => {
      const qb = scopeBuilder();
      applyAdmissionVisibilityScope(
        qb as unknown as SelectQueryBuilder<Admission>,
        actor(role),
        'a',
      );

      const [sql, params] = qb.andWhere.mock.calls[0];
      expect(sql).toContain('psa.admission_id = a.id');
      expect(sql).toContain('eo.revoked_at IS NULL');
      expect(params).toEqual({ scopeActorId: 'user-1' });
    },
  );

  it('shows nothing to an unknown role', () => {
    const qb = scopeBuilder();
    applyAdmissionVisibilityScope(qb as unknown as SelectQueryBuilder<Admission>, actor('VISITOR'));
    expect(qb.andWhere).toHaveBeenCalledWith('1 = 0');
  });
});

describe('Patient record access', () => {
  it('refuses administrators and records the refusal', async () => {
    await expect(
      assertCanAccessPatient(actor(UserRole.ADMIN), 'patient-1', '10.0.0.1', 'req-1'),
    ).rejects.toMatchObject({ statusCode: 403, code: 'PATIENT_ACCESS_DENIED' });
    expect(auditRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PATIENT_ACCESS_DENIED',
        entityName: 'Patient',
        details: expect.objectContaining({ reason: 'PATIENT_ACCESS:ADMIN_PATIENT_LEVEL_DENIED' }),
      }),
    );
  });

  it('reports a missing patient as not found', async () => {
    const { em } = manager({ patient: null });
    await expect(
      assertCanAccessPatient(
        actor(UserRole.DOCTOR),
        'patient-1',
        null,
        null,
        'X',
        em as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({ statusCode: 404, code: 'PATIENT_NOT_FOUND' });
  });

  it('lets a clinician in through an authorized admission', async () => {
    const patient = { id: 'patient-1' };
    const { em, qb } = manager({ patient, count: 1 });

    await expect(
      assertCanAccessPatient(
        actor(UserRole.NURSE_STAFF),
        'patient-1',
        null,
        null,
        'X',
        em as unknown as EntityManager,
      ),
    ).resolves.toBe(patient);
    expect(qb.where).toHaveBeenCalledWith('admission.patientId = :patientId', {
      patientId: 'patient-1',
    });
  });

  it('refuses a clinician with no authorized admission, even if the audit write fails', async () => {
    auditRepo.save.mockRejectedValueOnce(new Error('db down'));
    const { em } = manager({ patient: { id: 'patient-1' }, count: 0 });

    await expect(
      assertCanAccessPatient(
        actor(UserRole.DOCTOR),
        'patient-1',
        null,
        null,
        'PII_VIEW',
        em as unknown as EntityManager,
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: 'PATIENT_ACCESS_DENIED' });
    expect(auditRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({ reason: 'PII_VIEW:UNASSIGNED_PATIENT' }),
      }),
    );
  });
});

describe('Admission access through the service', () => {
  it('lets an assigned clinician in without checking overrides', async () => {
    const admission = { id: 'admission-1' };
    const { em, qb } = manager({ admission, count: 1 });

    await expect(
      patientAuthorizationService.assertCanAccessAdmission(
        actor(UserRole.DOCTOR),
        'admission-1',
        undefined,
        undefined,
        undefined,
        em as unknown as EntityManager,
      ),
    ).resolves.toBe(admission);
    expect(qb.getCount).toHaveBeenCalledTimes(1);
  });

  it('records the default context when an admin is refused', async () => {
    await expect(
      patientAuthorizationService.assertCanAccessAdmission(actor(UserRole.ADMIN), 'admission-1'),
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(auditRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        ipAddress: null,
        details: expect.objectContaining({
          requestId: null,
          reason: 'ADMISSION_ACCESS:ADMIN_PATIENT_LEVEL_DENIED',
        }),
      }),
    );
  });
});
