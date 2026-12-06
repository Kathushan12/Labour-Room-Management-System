import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';
import { Admission } from '../../src/database/entities/Admission.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import { MaternalObservation } from '../../src/database/entities/MaternalObservation.js';
import { FetalObservation } from '../../src/database/entities/FetalObservation.js';
import { LabourAssessment } from '../../src/database/entities/LabourAssessment.js';
import { ContractionObservation } from '../../src/database/entities/ContractionObservation.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';

const mocks = vi.hoisted(() => ({
  getRepository: vi.fn(),
  assertAccess: vi.fn(async () => undefined),
}));

vi.mock('../../src/config/database.js', () => ({
  AppDataSource: { getRepository: mocks.getRepository },
}));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  patientAuthorizationService: { assertCanAccessAdmission: mocks.assertAccess },
}));

import { PartographService } from '../../src/modules/clinical-observations/partograph.service.js';

const ADMISSION_ID = 'adm-1';
const nurse = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;
const T0 = new Date('2026-12-06T02:00:00Z');
const at = (hours: number) => new Date(T0.getTime() + hours * 3600 * 1000);

let admission: object | null;
let rows: Map<unknown, object[]>;
let auditSave: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  admission = {
    id: ADMISSION_ID,
    admissionReferenceId: 'ADM-2026-0042',
    admissionCategory: 'LABOUR',
    currentCarePlan: null,
    admittedAt: T0,
  };
  rows = new Map<unknown, object[]>([
    [MaternalObservation, []],
    [FetalObservation, []],
    [LabourAssessment, []],
    [ContractionObservation, []],
  ]);
  auditSave = vi.fn(async (row: object) => row);
  mocks.getRepository.mockImplementation((target: unknown) => {
    if (target === Admission) return { findOne: async () => admission };
    if (target === AuditLog) return { save: auditSave };
    const qb = {
      where: () => qb,
      andWhere: () => qb,
      orderBy: () => qb,
      getMany: async () => rows.get(target) ?? [],
    };
    return { createQueryBuilder: () => qb };
  });
});

const service = new PartographService();

describe('getPartograph', () => {
  it('checks patient access before reading anything', async () => {
    mocks.assertAccess.mockRejectedValueOnce(new Error('denied'));
    await expect(service.getPartograph(ADMISSION_ID, nurse)).rejects.toThrow('denied');
    expect(mocks.getRepository).not.toHaveBeenCalled();
  });

  it('throws for an unknown admission', async () => {
    admission = null;
    await expect(service.getPartograph('missing', nurse)).rejects.toThrow('Admission not found');
  });

  it('draws the alert and action lines from the first dilation of 4 cm or more', async () => {
    rows.set(LabourAssessment, [
      { id: 'la-1', observationTimestamp: at(0), cervicalDilationCm: '3' },
      { id: 'la-2', observationTimestamp: at(2), cervicalDilationCm: '5', supersedesId: 'la-x' },
    ]);
    const chart = await service.getPartograph(ADMISSION_ID, nurse);

    const progress = chart.labourProgress;
    expect(progress.cervicalDilationSeries).toEqual([
      expect.objectContaining({ dilationCm: 3, isAmended: false }),
      expect.objectContaining({ dilationCm: 5, isAmended: true }),
    ]);
    expect(progress.alertLinePoints).toEqual([
      { timestamp: at(2).toISOString(), dilationCm: 4 },
      { timestamp: at(8).toISOString(), dilationCm: 10 },
    ]);
    expect(progress.actionLinePoints).toEqual([
      { timestamp: at(6).toISOString(), dilationCm: 4 },
      { timestamp: at(12).toISOString(), dilationCm: 10 },
    ]);
  });

  it('has no reference lines before active labour', async () => {
    rows.set(LabourAssessment, [
      { id: 'la-1', observationTimestamp: at(0), cervicalDilationCm: '3' },
    ]);
    const chart = await service.getPartograph(ADMISSION_ID, nurse);
    expect(chart.labourProgress.alertLinePoints).toBeUndefined();
    expect(chart.labourProgress.actionLinePoints).toBeUndefined();
  });

  it('merges liquor from fetal and labour records in time order', async () => {
    rows.set(FetalObservation, [
      { id: 'fo-1', observationTimestamp: at(3), fetalHeartRateBpm: 142, liquorStatus: 'CLEAR' },
      { id: 'fo-2', observationTimestamp: at(4), fetalHeartRateBpm: null, liquorStatus: null },
    ]);
    rows.set(LabourAssessment, [
      { id: 'la-1', observationTimestamp: at(1), liquorAppearance: 'INTACT', moulding: '0' },
    ]);
    const chart = await service.getPartograph(ADMISSION_ID, nurse);

    expect(chart.fetalCondition.fhrSeries).toEqual([
      expect.objectContaining({ fhrBpm: 142, observationId: 'fo-1' }),
    ]);
    expect(chart.fetalCondition.liquorSeries.map((p) => p.observationId)).toEqual(['la-1', 'fo-1']);
    expect(chart.fetalCondition.mouldingSeries).toHaveLength(1);
  });

  it('builds the maternal series only from complete readings', async () => {
    rows.set(MaternalObservation, [
      {
        id: 'mo-1',
        observationTimestamp: at(1),
        systolicBp: 150,
        diastolicBp: 100,
        pulseRateBpm: 96,
        temperatureCelsius: '37.8',
        bloodGlucoseValue: '6.1',
        bloodGlucoseUnit: 'MMOL_L',
      },
      { id: 'mo-2', observationTimestamp: at(2), systolicBp: 140, diastolicBp: null },
    ]);
    rows.set(ContractionObservation, [
      { id: 'co-1', observationTimestamp: at(1), contractionsCount: 3, durationSeconds: 40 },
    ]);
    const chart = await service.getPartograph(ADMISSION_ID, nurse);

    const maternal = chart.maternalCondition;
    expect(maternal.bloodPressureSeries).toEqual([
      expect.objectContaining({ systolic: 150, diastolic: 100 }),
    ]);
    expect(maternal.temperatureSeries[0].tempCelsius).toBe(37.8);
    expect(maternal.bloodGlucoseSeries[0]).toMatchObject({ value: 6.1, unit: 'MMOL_L' });
    expect(chart.contractions[0]).toMatchObject({
      frequencyPer10Min: 3,
      durationSeconds: 40,
      intensity: null,
    });
  });

  it('logs the access with the Ref ID and counts, never patient details', async () => {
    const chart = await service.getPartograph(ADMISSION_ID, nurse);
    expect(chart).toMatchObject({
      admissionReferenceId: 'ADM-2026-0042',
      timezone: 'Asia/Colombo',
    });
    expect(auditSave).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PARTOGRAPH_ACCESSED',
        userId: 'nurse-1',
        details: expect.objectContaining({ admissionReferenceId: 'ADM-2026-0042', fhrCount: 0 }),
      }),
    );
  });
});
