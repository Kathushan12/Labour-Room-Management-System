import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdmissionStatus, StaffAssignmentRole, UserRole } from '@lrms/shared';
import { Admission } from '../../src/database/entities/Admission.js';
import { User } from '../../src/database/entities/User.js';
import { Role } from '../../src/database/entities/Role.js';
import { StaffWardAssignment } from '../../src/database/entities/StaffWardAssignment.js';
import { PatientStaffAssignment } from '../../src/database/entities/PatientStaffAssignment.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn(), getRepository: vi.fn() },
  assertAccess: vi.fn(async () => undefined),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  assertCanAccessAdmission: mocks.assertAccess,
}));
vi.mock('../../src/modules/patient-assignments/patient-assignment.dto.js', () => ({
  serializePatientStaffAssignment: (row: object) => ({ ...row }),
  serializeAdmissionStaffResponsibility: (id: string, ref: string, rows: unknown[]) => ({
    admissionId: id,
    admissionReferenceId: ref,
    rows,
  }),
}));

import { PatientAssignmentService } from '../../src/modules/patient-assignments/patient-assignment.service.js';

const ADMISSION_ID = 'adm-1';
const WARD_ID = 'ward-18';
const admin = { id: 'admin-1', role: UserRole.ADMIN } as unknown as RequestUser;
const nurseActor = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;

const doctorRole = makeEntity(Role, { id: 'r-doc', name: UserRole.DOCTOR });
const nurseRole = makeEntity(Role, { id: 'r-nurse', name: UserRole.NURSE_STAFF });

let service: PatientAssignmentService;
let tm: FakeManager;
let admission: Admission | null;
let staff: User | null;
let wardAssignment: StaffWardAssignment | null;
let active: PatientStaffAssignment[];
let byId: PatientStaffAssignment | null;

function matches(row: PatientStaffAssignment, where: Record<string, unknown>) {
  if (row.unassignedAt) return false;
  if (where.assignmentRole && row.assignmentRole !== where.assignmentRole) return false;
  if (where.staffId && row.staffId !== where.staffId) return false;
  return true;
}

function audits(): string[] {
  return tm.savedOf(AuditLog).map((a) => a.action);
}

beforeEach(() => {
  vi.clearAllMocks();
  service = new PatientAssignmentService();
  tm = createFakeManager();
  admission = makeEntity(Admission, {
    id: ADMISSION_ID,
    wardId: WARD_ID,
    admissionReferenceId: 'ADM-2026-0042',
    status: AdmissionStatus.ADMITTED,
  });
  staff = makeEntity(User, { id: 'doc-2', isActive: true, role: doctorRole });
  wardAssignment = makeEntity(StaffWardAssignment, { isActive: true, endedAt: null });
  active = [];
  byId = null;

  tm.onFindOne(Admission, () => admission);
  tm.onFindOne(User, () => staff);
  tm.onFindOne(StaffWardAssignment, () => wardAssignment);
  tm.onFindOne(PatientStaffAssignment, (opts) => {
    const where = (opts as { where: Record<string, unknown> }).where;
    if (where.id) {
      const saved = tm.savedOf(PatientStaffAssignment).find((r) => r.id === where.id);
      return saved ?? byId;
    }
    return active.find((row) => matches(row, where)) ?? null;
  });
  tm.onCount(
    PatientStaffAssignment,
    () =>
      active.filter(
        (r) =>
          !r.unassignedAt &&
          [StaffAssignmentRole.PRIMARY_NURSE, StaffAssignmentRole.SUPPORTING_NURSE].includes(
            r.assignmentRole,
          ),
      ).length,
  );
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
});

function assignment(role: StaffAssignmentRole, staffId: string, id = `psa-${staffId}`) {
  return makeEntity(PatientStaffAssignment, {
    id,
    admissionId: ADMISSION_ID,
    staffId,
    assignmentRole: role,
    unassignedAt: null,
  });
}

describe('assignPatientStaff (REQ-1.7, REQ-4.1)', () => {
  const asAttending = { staffId: 'doc-2', assignmentRole: StaffAssignmentRole.ATTENDING_DOCTOR };

  it('assigns an attending doctor on the ward and audits it with the Ref ID', async () => {
    const result = await service.assignPatientStaff(ADMISSION_ID, asAttending, admin, null, 'r1');
    expect(result).toMatchObject({ staffId: 'doc-2', assignedByUserId: 'admin-1' });
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({
      action: 'PATIENT_STAFF_ASSIGNED',
      details: expect.objectContaining({ admissionReferenceId: 'ADM-2026-0042' }),
    });
  });

  it('lets an admin skip the patient access check, but not a nurse', async () => {
    await service.assignPatientStaff(ADMISSION_ID, asAttending, admin, null, null);
    expect(mocks.assertAccess).not.toHaveBeenCalled();

    await service.assignPatientStaff(ADMISSION_ID, asAttending, nurseActor, null, null);
    expect(mocks.assertAccess).toHaveBeenCalledWith(
      nurseActor,
      ADMISSION_ID,
      null,
      null,
      'CARE_TEAM_CHANGE',
    );
  });

  it('stops a nurse without access before anything is written', async () => {
    mocks.assertAccess.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'FORBIDDEN' }));
    await expect(
      service.assignPatientStaff(ADMISSION_ID, asAttending, nurseActor, null, null),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(mocks.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('refuses a closed admission', async () => {
    admission!.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.assignPatientStaff(ADMISSION_ID, asAttending, admin, null, null),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
  });

  it('refuses a deactivated clinician', async () => {
    staff!.isActive = false;
    await expect(
      service.assignPatientStaff(ADMISSION_ID, asAttending, admin, null, null),
    ).rejects.toMatchObject({ code: 'USER_INACTIVE' });
  });

  it('matches the responsibility to the account role', async () => {
    await expect(
      service.assignPatientStaff(
        ADMISSION_ID,
        { staffId: 'doc-2', assignmentRole: StaffAssignmentRole.PRIMARY_NURSE },
        admin,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_STAFF_ROLE' });

    staff = makeEntity(User, { id: 'nurse-3', isActive: true, role: nurseRole });
    await expect(
      service.assignPatientStaff(
        ADMISSION_ID,
        { staffId: 'nurse-3', assignmentRole: StaffAssignmentRole.SUPPORTING_DOCTOR },
        admin,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'INVALID_STAFF_ROLE' });
  });

  it('requires an active assignment to the admission ward', async () => {
    wardAssignment = null;
    await expect(
      service.assignPatientStaff(ADMISSION_ID, asAttending, admin, null, null),
    ).rejects.toMatchObject({ code: 'STAFF_NOT_ASSIGNED_TO_WARD' });

    wardAssignment = makeEntity(StaffWardAssignment, { isActive: true, endedAt: new Date() });
    await expect(
      service.assignPatientStaff(ADMISSION_ID, asAttending, admin, null, null),
    ).rejects.toMatchObject({ code: 'STAFF_NOT_ASSIGNED_TO_WARD' });
  });

  it('keeps one attending doctor and one primary nurse at a time', async () => {
    active = [assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'doc-9')];
    await expect(
      service.assignPatientStaff(ADMISSION_ID, asAttending, admin, null, null),
    ).rejects.toMatchObject({ code: 'ACTIVE_ATTENDING_DOCTOR_EXISTS' });

    staff = makeEntity(User, { id: 'nurse-3', isActive: true, role: nurseRole });
    active = [assignment(StaffAssignmentRole.PRIMARY_NURSE, 'nurse-9')];
    await expect(
      service.assignPatientStaff(
        ADMISSION_ID,
        { staffId: 'nurse-3', assignmentRole: StaffAssignmentRole.PRIMARY_NURSE },
        admin,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'ACTIVE_PRIMARY_NURSE_EXISTS' });
  });

  it('refuses the same clinician twice in the same role', async () => {
    active = [assignment(StaffAssignmentRole.SUPPORTING_DOCTOR, 'doc-2')];
    await expect(
      service.assignPatientStaff(
        ADMISSION_ID,
        { staffId: 'doc-2', assignmentRole: StaffAssignmentRole.SUPPORTING_DOCTOR },
        admin,
        null,
        null,
      ),
    ).rejects.toMatchObject({ code: 'STAFF_ALREADY_ASSIGNED' });
  });
});

describe('transferPatientStaff', () => {
  const toDoc2 = {
    newStaffId: 'doc-2',
    assignmentRole: StaffAssignmentRole.ATTENDING_DOCTOR as const,
    reason: 'End of shift',
  };

  it('ends the outgoing doctor and assigns the new one in one step', async () => {
    const outgoing = assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'doc-9');
    active = [outgoing];
    await service.transferPatientStaff(ADMISSION_ID, toDoc2, admin, null, null);

    expect(outgoing.unassignedAt).toBeInstanceOf(Date);
    expect(outgoing).toMatchObject({ unassignedByUserId: 'admin-1', endReason: 'End of shift' });
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({
      action: 'PATIENT_STAFF_TRANSFERRED',
      details: expect.objectContaining({ outgoingStaffId: 'doc-9', incomingStaffId: 'doc-2' }),
    });
  });

  it('works when nobody holds the role yet', async () => {
    await service.transferPatientStaff(ADMISSION_ID, toDoc2, admin, null, null);
    expect(tm.savedOf(AuditLog)[0].details).toMatchObject({ outgoingStaffId: null });
  });

  it('refuses a transfer to the clinician who already holds the role', async () => {
    active = [assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'doc-2')];
    await expect(
      service.transferPatientStaff(ADMISSION_ID, toDoc2, admin, null, null),
    ).rejects.toMatchObject({ code: 'STAFF_ALREADY_ASSIGNED' });
  });

  it('refuses a nurse as attending doctor and a closed admission', async () => {
    staff = makeEntity(User, { id: 'doc-2', isActive: true, role: nurseRole });
    await expect(
      service.transferPatientStaff(ADMISSION_ID, toDoc2, admin, null, null),
    ).rejects.toMatchObject({ code: 'INVALID_STAFF_ROLE' });

    admission!.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.transferPatientStaff(ADMISSION_ID, toDoc2, admin, null, null),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
  });
});

describe('endPatientStaffAssignment (REQ-4.1)', () => {
  it('never removes the attending doctor of an active admission', async () => {
    byId = assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'doc-9');
    await expect(
      service.endPatientStaffAssignment(ADMISSION_ID, byId.id, { reason: 'x' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'ATTENDING_DOCTOR_REQUIRED' });
  });

  it('keeps at least one nurse on an active admission', async () => {
    byId = assignment(StaffAssignmentRole.PRIMARY_NURSE, 'nurse-9');
    active = [byId];
    await expect(
      service.endPatientStaffAssignment(ADMISSION_ID, byId.id, { reason: 'x' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'NURSE_REQUIRED' });

    active.push(assignment(StaffAssignmentRole.SUPPORTING_NURSE, 'nurse-8'));
    await service.endPatientStaffAssignment(
      ADMISSION_ID,
      byId.id,
      { reason: 'Moved to theatre' },
      admin,
      null,
      null,
    );
    expect(byId).toMatchObject({ endReason: 'Moved to theatre', unassignedByUserId: 'admin-1' });
    expect(audits()).toEqual(['PATIENT_STAFF_UNASSIGNED']);
  });

  it('allows ending the doctor once the admission is closed', async () => {
    admission!.status = AdmissionStatus.DISCHARGED;
    byId = assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'doc-9');
    await service.endPatientStaffAssignment(
      ADMISSION_ID,
      byId.id,
      { reason: 'Discharged' },
      admin,
      null,
      null,
    );
    expect(byId.unassignedAt).toBeInstanceOf(Date);
  });

  it('refuses an assignment that is missing or already ended', async () => {
    await expect(
      service.endPatientStaffAssignment(ADMISSION_ID, 'nope', { reason: 'x' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'ASSIGNMENT_NOT_FOUND' });

    byId = assignment(StaffAssignmentRole.SUPPORTING_DOCTOR, 'doc-9');
    byId.unassignedAt = new Date();
    await expect(
      service.endPatientStaffAssignment(ADMISSION_ID, byId.id, { reason: 'x' }, admin, null, null),
    ).rejects.toMatchObject({ code: 'ASSIGNMENT_ALREADY_ENDED' });
  });
});

describe('read models', () => {
  function builder(result: unknown[]) {
    const qb = {
      leftJoinAndSelect: () => qb,
      where: () => qb,
      andWhere: vi.fn(() => qb),
      orderBy: () => qb,
      getMany: async () => result,
    };
    return qb;
  }

  it('returns the care team with the admission Ref ID', async () => {
    const rows = [assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'doc-9')];
    mocks.dataSource.getRepository.mockImplementation((target: unknown) =>
      target === Admission
        ? { findOne: async () => admission }
        : { createQueryBuilder: () => builder(rows) },
    );
    const result = (await service.getAdmissionStaffResponsibility(ADMISSION_ID)) as unknown as {
      admissionReferenceId: string;
      rows: unknown[];
    };
    expect(result.admissionReferenceId).toBe('ADM-2026-0042');
    expect(result.rows).toHaveLength(1);

    admission = null;
    await expect(service.getAdmissionStaffResponsibility('missing')).rejects.toMatchObject({
      code: 'ADMISSION_NOT_FOUND',
    });
  });

  it('lists admissions missing an attending doctor or a primary nurse', async () => {
    const covered = makeEntity(Admission, {
      id: 'adm-covered',
      admittedAt: new Date('2026-12-06T01:00:00Z'),
      riskFlags: [],
    });
    const noNurse = makeEntity(Admission, {
      id: 'adm-no-nurse',
      admissionReferenceId: 'ADM-2026-0043',
      admittedAt: new Date('2026-12-06T02:00:00Z'),
      riskFlags: [
        { isActive: true, definition: { key: 'PRE_ECLAMPSIA' } },
        { isActive: false, definition: { key: 'GDM' } },
      ] as never,
    });
    const teams: Record<string, PatientStaffAssignment[]> = {
      'adm-covered': [
        assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'd'),
        assignment(StaffAssignmentRole.PRIMARY_NURSE, 'n'),
      ],
      'adm-no-nurse': [assignment(StaffAssignmentRole.ATTENDING_DOCTOR, 'd')],
    };
    const admissionQuery = builder([covered, noNurse]);
    mocks.dataSource.getRepository.mockImplementation((target: unknown) => {
      if (target === Admission) return { createQueryBuilder: () => admissionQuery };
      return {
        createQueryBuilder: () => {
          const qb = {
            where: (_sql: string, params: { admId: string }) => ({
              getMany: async () => teams[params.admId],
            }),
          };
          return qb;
        },
      };
    });

    const result = await service.listUnassignedAdmissions(WARD_ID);
    expect(admissionQuery.andWhere).toHaveBeenCalledWith('admission.wardId = :wardId', {
      wardId: WARD_ID,
    });
    expect(result).toEqual([
      expect.objectContaining({
        admissionId: 'adm-no-nurse',
        admissionReferenceId: 'ADM-2026-0043',
        missingAttendingDoctor: false,
        missingPrimaryNurse: true,
        activeRiskFlagKeys: ['PRE_ECLAMPSIA'],
      }),
    ]);
  });
});
