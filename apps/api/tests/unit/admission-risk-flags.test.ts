import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AdmissionStatus, RiskFlagKey, UserRole } from '@lrms/shared';
import {
  Admission,
  AdmissionRiskFlag,
  AuditLog,
  RiskFlagDefinition,
} from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { updateAdmissionRiskFlags } from '../../src/modules/admissions/admission.service.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn(), getRepository: vi.fn(), manager: {} as unknown },
  assertCanAccessAdmission: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({ emitBedUpdated: vi.fn() }));
vi.mock('../../src/common/crypto/blind-index.service.js', () => ({
  blindIndexService: { computeBlindIndex: () => 'nic-blind-index' },
}));
vi.mock('../../src/modules/patients/patient.repository.js', () => ({
  findPatientByNicBlindIndex: vi.fn(),
}));
vi.mock('../../src/modules/patients/patient.dto.js', () => ({
  applyEncryptedPatientPii: vi.fn(),
}));
vi.mock('../../src/modules/admissions/admission.repository.js', () => ({
  findActiveRiskFlagDefinitions: vi.fn(),
  findPaginatedAdmissions: vi.fn(),
}));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  assertCanAccessAdmission: mocks.assertCanAccessAdmission,
}));
vi.mock('../../src/modules/admissions/admission.dto.js', () => ({
  toAdmissionDto: (a: Admission) => ({ id: a.id }),
  toAdmissionSummaryDto: vi.fn(),
}));

const ADMISSION_ID = 'admission-1';
const nurse = {
  id: 'nurse-1',
  role: UserRole.NURSE_STAFF,
  permissions: [],
} as unknown as RequestUser;

const definition = (key: RiskFlagKey) =>
  makeEntity(RiskFlagDefinition, { id: `def-${key}`, key, isActive: true });

let tm: FakeManager;
let admission: Admission;
let activeFlags: AdmissionRiskFlag[];

function update(input: Parameters<typeof updateAdmissionRiskFlags>[2]) {
  return updateAdmissionRiskFlags(nurse, ADMISSION_ID, input, '127.0.0.1', 'req-1');
}

function auditActions(): string[] {
  return tm.savedOf(AuditLog).map((a) => a.action);
}

beforeEach(() => {
  vi.clearAllMocks();
  admission = makeEntity(Admission, {
    id: ADMISSION_ID,
    admissionReferenceId: 'LR-2612-0001',
    status: AdmissionStatus.ADMITTED,
    noListedRiskFlagsConfirmed: false,
  });
  activeFlags = [
    makeEntity(AdmissionRiskFlag, {
      id: 'flag-htn',
      admissionId: ADMISSION_ID,
      isActive: true,
      notes: 'On labetalol',
      definition: definition(RiskFlagKey.HYPERTENSION),
    }),
  ];

  tm = createFakeManager()
    .onFindOne(Admission, () => admission)
    .onFind(AdmissionRiskFlag, () => activeFlags)
    .onFind(RiskFlagDefinition, (options) => {
      const keys = (options as { where: { key: { value: RiskFlagKey[] } } }).where.key.value;
      return keys.filter((key) => key !== RiskFlagKey.OTHER).map(definition);
    });
  mocks.dataSource.manager = tm;
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
});

describe('updating risk flags on an admission', () => {
  it('checks the user may open this patient before changing anything', async () => {
    mocks.assertCanAccessAdmission.mockRejectedValueOnce(new Error('not your patient'));
    await expect(update({ riskFlagKeys: [], noListedRiskFlagsConfirmed: true })).rejects.toThrow(
      'not your patient',
    );
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('refuses changes once the admission is closed', async () => {
    admission.status = AdmissionStatus.DISCHARGED;
    await expect(
      update({ riskFlagKeys: [RiskFlagKey.HYPERTENSION], noListedRiskFlagsConfirmed: false }),
    ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('keeps a removed flag in the history and audits the removal', async () => {
    await update({ riskFlagKeys: [], noListedRiskFlagsConfirmed: true, reason: 'BP normal' });

    const htn = activeFlags[0];
    expect(htn.isActive).toBe(false);
    expect(htn.deactivatedByUserId).toBe(nurse.id);
    expect(htn.deactivatedAt).toBeInstanceOf(Date);
    expect(auditActions()).toEqual(['RISK_FLAG_REMOVED']);
    expect(tm.savedOf(AuditLog)[0].details).toMatchObject({
      riskFlagKey: RiskFlagKey.HYPERTENSION,
      reason: 'BP normal',
    });
    expect(admission.noListedRiskFlagsConfirmed).toBe(true);
  });

  it('adds a new flag with its note and audits the addition', async () => {
    await update({
      riskFlagKeys: [RiskFlagKey.HYPERTENSION, RiskFlagKey.GESTATIONAL_DIABETES],
      riskFlagNotes: { [RiskFlagKey.GESTATIONAL_DIABETES]: 'Diet controlled' },
      noListedRiskFlagsConfirmed: false,
    });

    const added = tm.savedOf(AdmissionRiskFlag).filter((f) => f.id !== 'flag-htn');
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({
      riskFlagDefinitionId: `def-${RiskFlagKey.GESTATIONAL_DIABETES}`,
      flaggedByUserId: nurse.id,
      notes: 'Diet controlled',
      isActive: true,
    });
    expect(auditActions()).toEqual(['RISK_FLAG_ADDED']);
    expect(activeFlags[0].isActive).toBe(true);
  });

  it('leaves the note on a kept flag alone unless a new note is sent for it', async () => {
    await update({ riskFlagKeys: [RiskFlagKey.HYPERTENSION], noListedRiskFlagsConfirmed: false });
    expect(activeFlags[0].notes).toBe('On labetalol');

    await update({
      riskFlagKeys: [RiskFlagKey.HYPERTENSION],
      riskFlagNotes: { [RiskFlagKey.HYPERTENSION]: 'Labetalol stopped' },
      noListedRiskFlagsConfirmed: false,
    });
    expect(activeFlags[0].notes).toBe('Labetalol stopped');
    expect(auditActions()).toEqual([]);
  });

  it('records when the risk assessment was last completed', async () => {
    await update({ riskFlagKeys: [RiskFlagKey.HYPERTENSION], noListedRiskFlagsConfirmed: false });
    expect(admission.riskAssessmentCompletedAt).toBeInstanceOf(Date);
  });

  it('rejects a flag with no active definition', async () => {
    await expect(
      update({ riskFlagKeys: [RiskFlagKey.OTHER], noListedRiskFlagsConfirmed: false }),
    ).rejects.toMatchObject({ code: 'INVALID_RISK_FLAG' });
    expect(tm.save).not.toHaveBeenCalled();
  });

  it('requires a flag or the confirmation that none apply', async () => {
    await expect(update({ riskFlagKeys: [], noListedRiskFlagsConfirmed: false })).rejects.toThrow();
    expect(mocks.dataSource.transaction).not.toHaveBeenCalled();
  });
});
