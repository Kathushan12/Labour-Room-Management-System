import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionStatus,
  AmnioticFluid,
  CarePlanState,
  ClinicalObservationType,
  ContractionIntensity,
  GlucoseUnit,
  MembraneStatus,
  UserRole,
} from '@lrms/shared';
import {
  Admission,
  AuditLog,
  ClinicalObservationAmendment,
  ContractionObservation,
  FetalObservation,
  LabourAssessment,
  MaternalObservation,
  Ward,
} from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { ClinicalObservationService } from '../../src/modules/clinical-observations/clinical-observation.service.js';
import { makeEntity } from './helpers/fake-entity-manager.js';

type Row = Record<string, unknown> & { id?: string };
type EntityClass = abstract new (...args: never[]) => object;

const db = vi.hoisted(() => ({
  rows: new Map<unknown, Record<string, unknown>[]>(),
  nextId: 1,
  assertCanAccessAdmission: vi.fn(),
}));

function rowsOf(target: unknown): Row[] {
  if (!db.rows.has(target)) db.rows.set(target, []);
  return db.rows.get(target) as Row[];
}

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => row[key] === value);
}

function fakeRepository(target: unknown) {
  const findOne = async ({ where }: { where: Row }) =>
    rowsOf(target).find((row) => matches(row, where)) ?? null;
  return {
    save: vi.fn(async (entity: Row) => {
      if (!entity.id) {
        entity.id = `id-${db.nextId++}`;
        rowsOf(target).push(entity);
      }
      return entity;
    }),
    findOne: vi.fn(findOne),
    findOneOrFail: vi.fn(async (options: { where: Row }) => {
      const found = await findOne(options);
      if (!found) throw new Error('not found');
      return found;
    }),
    createQueryBuilder: vi.fn(() => {
      let admissionId: unknown;
      let hideSuperseded = false;
      const qb = {
        leftJoinAndSelect: () => qb,
        orderBy: () => qb,
        where: (_sql: string, params: { admissionId: unknown }) => {
          admissionId = params.admissionId;
          return qb;
        },
        andWhere: (sql: string) => {
          if (sql.includes('NOT IN')) hideSuperseded = true;
          return qb;
        },
        getMany: async () => {
          const all = rowsOf(target).filter((row) => row.admissionId === admissionId);
          const superseded = new Set(all.map((row) => row.supersedesId).filter(Boolean));
          return hideSuperseded ? all.filter((row) => !superseded.has(row.id)) : all;
        },
      };
      return qb;
    }),
  };
}

const repositories = new Map<unknown, ReturnType<typeof fakeRepository>>();
function getRepository(target: unknown) {
  if (!repositories.has(target)) repositories.set(target, fakeRepository(target));
  return repositories.get(target)!;
}

vi.mock('../../src/config/database.js', () => ({
  AppDataSource: {
    getRepository: (target: unknown) => getRepository(target),
    transaction: async (work: (tx: unknown) => unknown) =>
      work({ getRepository: (target: unknown) => getRepository(target) }),
  },
}));
vi.mock('../../src/modules/admissions/patient-authorization.service.js', () => ({
  patientAuthorizationService: { assertCanAccessAdmission: db.assertCanAccessAdmission },
}));
vi.mock('../../src/modules/clinical-observations/observation.dto.js', () => {
  const copy = (row: object) => ({ ...row });
  return {
    toMaternalObservationDto: copy,
    toFetalObservationDto: copy,
    toLabourAssessmentDto: copy,
    toContractionObservationDto: copy,
    toClinicalObservationAmendmentDto: copy,
  };
});

const ADMISSION_ID = 'admission-1';
const nurse = {
  id: 'nurse-1',
  role: UserRole.NURSE_STAFF,
  permissions: [],
} as unknown as RequestUser;
const doctor = { id: 'doctor-1', role: UserRole.DOCTOR, permissions: [] } as unknown as RequestUser;

let service: ClinicalObservationService;
let admission: Admission;

function saved<T extends EntityClass>(target: T): Row[] {
  return rowsOf(target);
}

function auditActions(): unknown[] {
  return rowsOf(AuditLog).map((row) => row.action);
}

beforeEach(() => {
  vi.clearAllMocks();
  db.rows.clear();
  repositories.clear();
  db.nextId = 1;
  admission = makeEntity(Admission, {
    id: ADMISSION_ID,
    status: AdmissionStatus.ADMITTED,
    currentCarePlan: CarePlanState.NORMAL_DELIVERY,
    admittedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
  });
  rowsOf(Admission).push(admission as unknown as Row);
  service = new ClinicalObservationService();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('recording observations', () => {
  it('checks the user may open this patient first', async () => {
    db.assertCanAccessAdmission.mockRejectedValueOnce(new Error('not your patient'));
    await expect(
      service.recordMaternalObservation(ADMISSION_ID, nurse, { pulseRateBpm: 88 }),
    ).rejects.toThrow('not your patient');
    expect(saved(MaternalObservation)).toHaveLength(0);
  });

  it('refuses an admission that does not exist', async () => {
    await expect(
      service.recordFetalObservation('missing', nurse, { fetalHeartRateBpm: 140 }),
    ).rejects.toThrow('Admission not found');
  });

  it('refuses new observations once the admission is closed', async () => {
    admission.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.recordMaternalObservation(ADMISSION_ID, nurse, { pulseRateBpm: 88 }),
    ).rejects.toMatchObject({ code: 'ADMISSION_ALREADY_DISCHARGED' });
    expect(saved(MaternalObservation)).toHaveLength(0);
  });

  it('saves maternal vitals with the recorder and audits which values were taken', async () => {
    await service.recordMaternalObservation(ADMISSION_ID, nurse, {
      systolicBp: 118,
      diastolicBp: 76,
      pulseRateBpm: 82,
      bloodGlucoseValue: 5.4,
      bloodGlucoseUnit: GlucoseUnit.MMOL_L,
    });

    expect(saved(MaternalObservation)[0]).toMatchObject({
      admissionId: ADMISSION_ID,
      recordedByUserId: nurse.id,
      systolicBp: 118,
      diastolicBp: 76,
      pulseRateBpm: 82,
      temperatureCelsius: null,
    });
    const audit = rowsOf(AuditLog)[0];
    expect(audit.action).toBe('MATERNAL_OBSERVATION_RECORDED');
    expect(audit.details).toMatchObject({
      hasBloodPressure: true,
      hasPulse: true,
      hasTemperature: false,
      hasGlucose: true,
    });
  });

  it('uses the time the nurse entered, and now when none is given', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T04:00:00Z'));

    await service.recordMaternalObservation(ADMISSION_ID, nurse, {
      pulseRateBpm: 90,
      observationTimestamp: '2026-12-06T03:45:00Z',
    });
    await service.recordMaternalObservation(ADMISSION_ID, nurse, { pulseRateBpm: 92 });

    const [entered, defaulted] = saved(MaternalObservation);
    expect((entered.observationTimestamp as Date).toISOString()).toBe('2026-12-06T03:45:00.000Z');
    expect((defaulted.observationTimestamp as Date).toISOString()).toBe('2026-12-06T04:00:00.000Z');
  });

  it('refuses impossible maternal values and saves nothing', async () => {
    await expect(
      service.recordMaternalObservation(ADMISSION_ID, nurse, { systolicBp: 70, diastolicBp: 90 }),
    ).rejects.toThrow();
    await expect(service.recordMaternalObservation(ADMISSION_ID, nurse, {})).rejects.toThrow();
    expect(saved(MaternalObservation)).toHaveLength(0);
    expect(rowsOf(AuditLog)).toHaveLength(0);
  });

  it('saves a fetal heart rate in beats per minute', async () => {
    await service.recordFetalObservation(ADMISSION_ID, nurse, {
      fetalHeartRateBpm: 142,
      liquorStatus: AmnioticFluid.CLEAR,
    });
    expect(saved(FetalObservation)[0]).toMatchObject({
      fetalHeartRateBpm: 142,
      fetalHeartRateUnit: 'BPM',
      liquorStatus: AmnioticFluid.CLEAR,
    });
    expect(auditActions()).toEqual(['FETAL_OBSERVATION_RECORDED']);
  });

  it('saves a labour assessment', async () => {
    await service.recordLabourAssessment(ADMISSION_ID, nurse, {
      cervicalDilationCm: 5,
      cervicalEffacementPercent: 60,
      membraneStatus: MembraneStatus.INTACT,
    });
    expect(saved(LabourAssessment)[0]).toMatchObject({
      cervicalDilationCm: 5,
      cervicalEffacementPercent: 60,
      membraneStatus: MembraneStatus.INTACT,
      fetalDescentFifths: null,
    });
    expect(auditActions()).toEqual(['LABOUR_ASSESSMENT_RECORDED']);
  });

  it('counts contractions in a 10-minute window unless told otherwise', async () => {
    await service.recordContractionObservation(ADMISSION_ID, nurse, {
      contractionsCount: 3,
      durationSeconds: 40,
      intensity: ContractionIntensity.MODERATE,
    } as Parameters<ClinicalObservationService['recordContractionObservation']>[2]);
    expect(saved(ContractionObservation)[0]).toMatchObject({
      contractionsCount: 3,
      observationWindowMinutes: 10,
      durationSeconds: 40,
    });
    expect(auditActions()).toEqual(['CONTRACTION_OBSERVATION_RECORDED']);
  });
});

describe('correcting an observation', () => {
  async function recordPulse(pulse = 82): Promise<Row> {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T03:00:00Z'));
    await service.recordMaternalObservation(ADMISSION_ID, nurse, {
      pulseRateBpm: pulse,
      temperatureCelsius: 37.1,
    });
    vi.useRealTimers();
    return saved(MaternalObservation).at(-1)!;
  }

  const REASON = 'Wrong patient chart read';

  it('needs a reason of at least 10 characters', async () => {
    const original = await recordPulse();
    await expect(
      service.amendObservation(
        ADMISSION_ID,
        original.id!,
        ClinicalObservationType.MATERNAL,
        nurse,
        'typo',
        { pulseRateBpm: 90 },
      ),
    ).rejects.toThrow('at least 10 characters');
  });

  it('keeps the original and adds a linked new entry with the original time', async () => {
    const original = await recordPulse();
    const result = await service.amendObservation(
      ADMISSION_ID,
      original.id!,
      ClinicalObservationType.MATERNAL,
      nurse,
      `  ${REASON}  `,
      { pulseRateBpm: 90 },
    );

    const rows = saved(MaternalObservation);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ pulseRateBpm: 82 });
    expect(rows[1]).toMatchObject({
      pulseRateBpm: 90,
      temperatureCelsius: 37.1,
      supersedesId: original.id,
      supersedeReason: REASON,
      observationTimestamp: original.observationTimestamp,
    });
    expect(result.amendment).toMatchObject({
      originalObservationId: original.id,
      amendedObservationId: rows[1].id,
      amendedByUserId: nurse.id,
      previousValues: expect.objectContaining({ pulseRateBpm: 82, temperatureCelsius: 37.1 }),
      amendedValues: { pulseRateBpm: 90 },
    });
    expect(auditActions()).toContain('CLINICAL_OBSERVATION_AMENDED');
  });

  it('reads decimal columns stored as text back as numbers', async () => {
    const original = await recordPulse();
    original.temperatureCelsius = '37.1';
    await service.amendObservation(
      ADMISSION_ID,
      original.id!,
      ClinicalObservationType.MATERNAL,
      nurse,
      REASON,
      { pulseRateBpm: 90 },
    );
    expect(saved(MaternalObservation)[1].temperatureCelsius).toBe(37.1);
  });

  it('refuses a second correction of the same entry', async () => {
    const original = await recordPulse();
    const amend = () =>
      service.amendObservation(
        ADMISSION_ID,
        original.id!,
        ClinicalObservationType.MATERNAL,
        nurse,
        REASON,
        { pulseRateBpm: 90 },
      );
    await amend();
    await expect(amend()).rejects.toMatchObject({ code: 'OBSERVATION_ALREADY_AMENDED' });
  });

  it('checks the corrected values against the same limits', async () => {
    const original = await recordPulse();
    await expect(
      service.amendObservation(
        ADMISSION_ID,
        original.id!,
        ClinicalObservationType.MATERNAL,
        nurse,
        REASON,
        { pulseRateBpm: 900 },
      ),
    ).rejects.toThrow();
    expect(saved(MaternalObservation)).toHaveLength(1);
    expect(saved(ClinicalObservationAmendment)).toHaveLength(0);
  });

  it('refuses an entry from another admission', async () => {
    const original = await recordPulse();
    original.admissionId = 'admission-2';
    await expect(
      service.amendObservation(
        ADMISSION_ID,
        original.id!,
        ClinicalObservationType.MATERNAL,
        nurse,
        REASON,
        { pulseRateBpm: 90 },
      ),
    ).rejects.toThrow('not found');
  });

  it('lets only a doctor correct a closed admission', async () => {
    const original = await recordPulse();
    admission.status = AdmissionStatus.DISCHARGED;
    const amend = (actor: RequestUser) =>
      service.amendObservation(
        ADMISSION_ID,
        original.id!,
        ClinicalObservationType.MATERNAL,
        actor,
        REASON,
        { pulseRateBpm: 90 },
      );
    await expect(amend(nurse)).rejects.toMatchObject({ code: 'ADMISSION_ALREADY_DISCHARGED' });
    await expect(amend(doctor)).resolves.toBeDefined();
  });

  it('corrects fetal, labour and contraction entries too', async () => {
    await service.recordFetalObservation(ADMISSION_ID, nurse, { fetalHeartRateBpm: 142 });
    await service.recordLabourAssessment(ADMISSION_ID, nurse, { cervicalDilationCm: 5 });
    await service.recordContractionObservation(ADMISSION_ID, nurse, {
      contractionsCount: 3,
    } as Parameters<ClinicalObservationService['recordContractionObservation']>[2]);

    await service.amendObservation(
      ADMISSION_ID,
      saved(FetalObservation)[0].id!,
      ClinicalObservationType.FETAL,
      nurse,
      REASON,
      { fetalHeartRateBpm: 138 },
    );
    await service.amendObservation(
      ADMISSION_ID,
      saved(LabourAssessment)[0].id!,
      ClinicalObservationType.LABOUR_ASSESSMENT,
      nurse,
      REASON,
      { cervicalDilationCm: 6 },
    );
    await service.amendObservation(
      ADMISSION_ID,
      saved(ContractionObservation)[0].id!,
      ClinicalObservationType.CONTRACTION,
      nurse,
      REASON,
      { contractionsCount: 4 },
    );

    expect(saved(FetalObservation)[1]).toMatchObject({ fetalHeartRateBpm: 138 });
    expect(saved(LabourAssessment)[1]).toMatchObject({ cervicalDilationCm: 6 });
    expect(saved(ContractionObservation)[1]).toMatchObject({ contractionsCount: 4 });
    expect(saved(ClinicalObservationAmendment)).toHaveLength(3);
  });

  it('refuses an unknown observation type', async () => {
    await expect(
      service.amendObservation(
        ADMISSION_ID,
        'x',
        'BLOOD_TEST' as ClinicalObservationType,
        nurse,
        REASON,
        {},
      ),
    ).rejects.toThrow('Invalid observation type');
  });
});

describe('observation summary', () => {
  it('shows only the current version of a corrected entry, newest first', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T03:00:00Z'));
    await service.recordMaternalObservation(ADMISSION_ID, nurse, { pulseRateBpm: 80 });
    vi.setSystemTime(new Date('2026-12-06T03:30:00Z'));
    await service.recordMaternalObservation(ADMISSION_ID, nurse, { pulseRateBpm: 84 });
    await service.amendObservation(
      ADMISSION_ID,
      saved(MaternalObservation)[0].id!,
      ClinicalObservationType.MATERNAL,
      nurse,
      'Wrong patient chart read',
      { pulseRateBpm: 81 },
    );

    const summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary.maternalCount).toBe(2);
    expect(summary.maternalObservations.map((m) => m.pulseRateBpm)).toEqual([81, 84]);
    expect(summary.amendments).toHaveLength(1);
  });

  it('reminds the nurse when no fetal heart rate was recorded in the last 30 minutes', async () => {
    let summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary.fhrObservationDue).toBe(true);
    expect(summary.lastFetalHeartRateAt).toBeNull();

    await service.recordFetalObservation(ADMISSION_ID, nurse, { fetalHeartRateBpm: 140 });
    summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary.fhrObservationDue).toBe(false);
  });

  it('gives no fetal heart rate reminder outside active labour or after discharge', async () => {
    admission.currentCarePlan = CarePlanState.OBSERVATION_20PLUS;
    expect(
      (await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse)).fhrObservationDue,
    ).toBe(false);

    admission.currentCarePlan = CarePlanState.NORMAL_DELIVERY;
    admission.status = AdmissionStatus.DISCHARGED;
    expect(
      (await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse)).fhrObservationDue,
    ).toBe(false);
  });

  it('uses the ward intervals for fetal heart rate and maternal vitals', async () => {
    admission.wardId = 'ward-18';
    rowsOf(Ward).push({
      id: 'ward-18',
      observationIntervals: {
        [CarePlanState.NORMAL_DELIVERY]: { fetalHeartRateMinutes: 15, maternalVitalsMinutes: 60 },
      },
    });

    let summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary).toMatchObject({
      fhrObservationDueAfterMinutes: 15,
      maternalVitalsDueAfterMinutes: 60,
      maternalVitalsDue: true,
      lastMaternalVitalsAt: null,
    });

    await service.recordMaternalObservation(ADMISSION_ID, nurse, {
      bloodGlucoseValue: 5.2,
      bloodGlucoseUnit: GlucoseUnit.MMOL_L,
    });
    summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary.maternalVitalsDue).toBe(true);

    await service.recordMaternalObservation(ADMISSION_ID, nurse, {
      systolicBp: 118,
      diastolicBp: 76,
    });
    summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary.maternalVitalsDue).toBe(false);
    expect(summary.lastMaternalVitalsAt).not.toBeNull();
  });

  it('switches to the second-stage FHR interval at full dilatation and tracks each vital sign', async () => {
    admission.wardId = 'ward-18';
    rowsOf(Ward).push({
      id: 'ward-18',
      observationSettingsNote: 'provisional, confirm with ward staff',
      observationIntervals: {
        [CarePlanState.NORMAL_DELIVERY]: {
          fetalHeartRateMinutes: 15,
          fetalHeartRateSecondStageMinutes: 5,
          maternalVitalsMinutes: null,
          pulseMinutes: 60,
          bloodPressureMinutes: 240,
        },
      },
    });

    let summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary).toMatchObject({
      secondStageOfLabour: false,
      fhrObservationDueAfterMinutes: 15,
      wardObservationSettingsNote: 'provisional, confirm with ward staff',
    });
    expect(summary.vitalSignReminders.map((r) => [r.vitalSign, r.dueAfterMinutes, r.due])).toEqual([
      // Admitted 2 hours ago: pulse is due, the 4-hourly blood pressure not yet.
      ['PULSE', 60, true],
      ['BLOOD_PRESSURE', 240, false],
    ]);

    await service.recordLabourAssessment(ADMISSION_ID, nurse, { cervicalDilationCm: 10 });
    await service.recordMaternalObservation(ADMISSION_ID, nurse, { pulseRateBpm: 88 });
    summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary.secondStageOfLabour).toBe(true);
    expect(summary.fhrObservationDueAfterMinutes).toBe(5);
    expect(summary.vitalSignReminders.map((r) => [r.vitalSign, r.due])).toEqual([
      ['PULSE', false],
      ['BLOOD_PRESSURE', false],
    ]);
  });

  it('shows no maternal vitals reminder while the ward has set no interval', async () => {
    const summary = await service.getAdmissionObservationsSummary(ADMISSION_ID, nurse);
    expect(summary).toMatchObject({
      maternalVitalsDue: false,
      maternalVitalsDueAfterMinutes: null,
      fhrObservationDueAfterMinutes: 30,
      vitalSignReminders: [],
      secondStageOfLabour: false,
      wardObservationSettingsNote: null,
    });
  });

  it('lets staff read the observations of a closed admission', async () => {
    admission.status = AdmissionStatus.DISCHARGED;
    await expect(
      service.getAdmissionObservationsSummary(ADMISSION_ID, nurse),
    ).resolves.toMatchObject({ totalObservationsCount: 0 });
  });
});
