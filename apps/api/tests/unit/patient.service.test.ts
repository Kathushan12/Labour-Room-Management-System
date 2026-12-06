import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';
import { AuditLog, Patient, PatientPii } from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { createFakeManager, makeEntity, type FakeManager } from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  dataSource: { transaction: vi.fn(), getRepository: vi.fn() },
  assertCanAccessPatient: vi.fn(),
  findByNic: vi.fn(),
  findAdmissions: vi.fn(async () => [{ id: 'adm-1' }]),
  findAudits: vi.fn(async () => []),
  blindIndex: vi.fn((nic: string) => (nic.trim() ? `bi:${nic.trim().toUpperCase()}` : null)),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: mocks.dataSource }));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  assertCanAccessPatient: mocks.assertCanAccessPatient,
}));
vi.mock('../../src/common/crypto/blind-index.service.js', () => ({
  blindIndexService: { computeBlindIndex: mocks.blindIndex },
}));
vi.mock('../../src/modules/patients/patient.repository.js', () => ({
  findAuthorizedPatientAdmissions: mocks.findAdmissions,
  findPatientByNicBlindIndex: mocks.findByNic,
  findPatientRelatedAudits: mocks.findAudits,
}));
vi.mock('../../src/modules/admissions/admission.dto.js', () => ({
  toAdmissionSummaryDto: (a: { id: string }) => ({ id: a.id }),
}));
vi.mock('../../src/modules/patients/patient.dto.js', () => ({
  applyEncryptedPatientPii: (pii: Record<string, unknown>, input: Record<string, unknown>) => {
    const updatedFields = Object.keys(input).filter((k) => input[k] !== undefined);
    for (const k of updatedFields) pii[`${k}Ciphertext`] = `enc:${String(input[k])}`;
    return { updatedFields };
  },
  decryptPatientPii: () => ({ fullName: 'Kumari Perera', nic: null, contactPhone: '0771234567' }),
  toPatientDto: (p: { id: string }, admissions: unknown[]) => ({ id: p.id, admissions }),
  toPatientSummaryDto: (p: { id: string }) => ({ id: p.id }),
}));

import {
  getPatientAdmissionsHistory,
  getPatientMasterRecord,
  lookupPatientByNic,
  revealPatientPii,
  updatePatientPii,
} from '../../src/modules/patients/patient.service.js';

const nurse = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;
const PATIENT_ID = 'pat-1';

let tm: FakeManager;
let auditSaves: object[];
let patient: Patient;

beforeEach(() => {
  vi.clearAllMocks();
  tm = createFakeManager();
  auditSaves = [];
  patient = makeEntity(Patient, { id: PATIENT_ID });
  mocks.assertCanAccessPatient.mockResolvedValue(patient);
  mocks.findByNic.mockResolvedValue(null);
  tm.onFindOne(Patient, () => patient);
  mocks.dataSource.transaction.mockImplementation(async (work: (m: FakeManager) => unknown) =>
    work(tm),
  );
  mocks.dataSource.getRepository.mockImplementation(() => ({
    create: (row: object) => Object.assign(new AuditLog(), row),
    save: async (row: object) => {
      auditSaves.push(row);
      return row;
    },
  }));
});

describe('patient records', () => {
  it('check patient access with the action being taken', async () => {
    const record = await getPatientMasterRecord(nurse, PATIENT_ID, null, 'r1');
    expect(mocks.assertCanAccessPatient).toHaveBeenCalledWith(
      nurse,
      PATIENT_ID,
      null,
      'r1',
      'GET_PATIENT_MASTER',
    );
    expect(record).toMatchObject({ admissions: [{ id: 'adm-1' }] });

    const history = await getPatientAdmissionsHistory(nurse, PATIENT_ID, null, null);
    expect(history.admissions).toEqual([{ id: 'adm-1' }]);
  });

  it('stop at the access check when it fails', async () => {
    mocks.assertCanAccessPatient.mockRejectedValueOnce(new Error('denied'));
    await expect(getPatientMasterRecord(nurse, PATIENT_ID, null, null)).rejects.toThrow('denied');
    expect(mocks.findAdmissions).not.toHaveBeenCalled();
  });
});

describe('revealPatientPii', () => {
  it('audits which fields were shown, never their values', async () => {
    const shown = await revealPatientPii(nurse, PATIENT_ID, '10.0.0.3', null);
    expect(shown.fullName).toBe('Kumari Perera');
    expect(auditSaves[0]).toMatchObject({
      action: 'PATIENT_PII_ACCESSED',
      details: expect.objectContaining({
        disclosedFieldsPresent: { fullName: true, nic: false, contactPhone: true },
      }),
    });
    expect(JSON.stringify(auditSaves)).not.toContain('Kumari');
    expect(JSON.stringify(auditSaves)).not.toContain('0771234567');
  });
});

describe('updatePatientPii', () => {
  it('encrypts the fields and audits only their names', async () => {
    await updatePatientPii(
      nurse,
      PATIENT_ID,
      { fullName: 'Kumari Perera', contactPhone: '0771234567' },
      null,
      null,
    );
    const [pii] = tm.savedOf(PatientPii);
    expect(pii).toMatchObject({ patientId: PATIENT_ID, fullNameCiphertext: 'enc:Kumari Perera' });
    const audit = tm.savedOf(AuditLog)[0];
    expect(audit.details).toMatchObject({ updatedFieldNames: ['fullName', 'contactPhone'] });
    expect(JSON.stringify(audit)).not.toContain('Kumari');
  });

  it('refuses a NIC that belongs to another patient and logs the match', async () => {
    mocks.findByNic.mockResolvedValue({ patient: { id: 'pat-other' } });
    await expect(
      updatePatientPii(nurse, PATIENT_ID, { nic: '199012345678' }, null, null),
    ).rejects.toMatchObject({ code: 'DUPLICATE_NIC_CONFLICT' });
    expect(auditSaves[0]).toMatchObject({
      action: 'PATIENT_DUPLICATE_MATCH_DETECTED',
      details: expect.objectContaining({ matchedOtherPatientId: 'pat-other' }),
    });
    expect(mocks.dataSource.transaction).not.toHaveBeenCalled();
  });

  it('allows re-saving the same NIC on the same patient', async () => {
    mocks.findByNic.mockResolvedValue({ patient: { id: PATIENT_ID } });
    await expect(
      updatePatientPii(nurse, PATIENT_ID, { nic: '199012345678' }, null, null),
    ).resolves.toEqual({ id: PATIENT_ID });
  });

  it('turns a database duplicate into the same conflict', async () => {
    mocks.dataSource.transaction.mockRejectedValueOnce(
      Object.assign(new Error('dup'), {
        code: '23505',
        constraint: 'uq_patient_pii_nic_blind_index',
      }),
    );
    await expect(
      updatePatientPii(nurse, PATIENT_ID, { nic: '199012345678' }, null, null),
    ).rejects.toMatchObject({ code: 'DUPLICATE_NIC_CONFLICT' });
  });
});

describe('lookupPatientByNic', () => {
  it('returns a match only when the caller may see that patient', async () => {
    mocks.findByNic.mockResolvedValue({ patient: { id: PATIENT_ID } });
    expect(await lookupPatientByNic(nurse, '199012345678', null, null)).toEqual({
      matches: [{ id: PATIENT_ID }],
    });

    mocks.assertCanAccessPatient.mockRejectedValueOnce(new Error('denied'));
    expect(await lookupPatientByNic(nurse, '199012345678', null, null)).toEqual({ matches: [] });
  });

  it('returns nothing for a blank or unknown NIC', async () => {
    expect(await lookupPatientByNic(nurse, '   ', null, null)).toEqual({ matches: [] });
    expect(await lookupPatientByNic(nurse, '200000000000', null, null)).toEqual({ matches: [] });
  });
});
