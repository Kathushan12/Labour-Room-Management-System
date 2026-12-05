import { ILike, IsNull } from 'typeorm';
import {
  AdmissionCategory,
  AdmissionStatus,
  AmnioticFluid,
  BedCleaningStatus,
  BedFunctioningStatus,
  BedOccupancyStatus,
  ContractionIntensity,
  RiskFlagKey,
} from '@lrms/shared';
import { AppDataSource, initializeDatabase } from '../config/database.js';
import { Admission, Bed, BedAllocationHistory, User, Ward } from '../database/entities/index.js';
import { blindIndexService } from '../common/crypto/blind-index.service.js';
import { findPatientByNicBlindIndex } from '../modules/patients/patient.repository.js';
import {
  AdmissionSpec,
  WARD_CODE,
  ensureAdmission,
  ensureOnDutyShift,
  ensureWardRoster,
  loadAdmin,
  toRequestUser,
} from '../database/seeds/demo-data.seed.js';

// Adds demo admissions on free beds without changing or removing existing data.
// Made-up patients only. Re-running skips patients that are already admitted.
// --escalation-test adds a second set of stable patients for trying out escalation alerts.
const NURSE_USERNAME = 'nurse.fernando';
const DOCTOR_USERNAME = 'dr.perera';

const PATIENTS: Omit<AdmissionSpec, 'bedNumber'>[] = [
  {
    fullName: 'Thilini Senanayake',
    nic: '199712304561',
    contactPhone: '+94 77 555 0104',
    category: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 39,
    riskFlags: [],
    nurse: 'nurse',
    doctor: 'doctor',
    observations: [
      {
        minutesAgo: 40,
        maternal: { systolicBp: 116, diastolicBp: 74, pulseRateBpm: 84, temperatureCelsius: 36.8 },
        fetal: {
          fetalHeartRateBpm: 144,
          variability: 'Moderate',
          liquorStatus: AmnioticFluid.CLEAR,
        },
        contraction: {
          contractionsCount: 3,
          observationWindowMinutes: 10,
          durationSeconds: 40,
          intensity: ContractionIntensity.MODERATE,
        },
      },
    ],
  },
  {
    fullName: 'Ishara Dissanayake',
    nic: '199634505672',
    contactPhone: '+94 71 555 0105',
    category: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 40,
    riskFlags: [RiskFlagKey.PRIOR_CESAREAN],
    nurse: 'nurse',
    doctor: 'doctor',
    observations: [
      {
        minutesAgo: 30,
        maternal: { systolicBp: 120, diastolicBp: 78, pulseRateBpm: 92, temperatureCelsius: 37.0 },
        fetal: {
          fetalHeartRateBpm: 150,
          variability: 'Moderate',
          liquorStatus: AmnioticFluid.CLEAR,
        },
      },
    ],
  },
  {
    fullName: 'Hasini Karunaratne',
    nic: '200171206783',
    contactPhone: '+94 76 555 0106',
    category: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 38,
    riskFlags: [],
    nurse: 'nurse',
    doctor: 'doctor',
    observations: [
      {
        minutesAgo: 20,
        maternal: { systolicBp: 112, diastolicBp: 72, pulseRateBpm: 80, temperatureCelsius: 36.7 },
        fetal: {
          fetalHeartRateBpm: 138,
          variability: 'Moderate',
          liquorStatus: AmnioticFluid.CLEAR,
        },
      },
    ],
  },
];

function stableObservation(
  minutesAgo: number,
  systolicBp: number,
  diastolicBp: number,
  pulseRateBpm: number,
  temperatureCelsius: number,
  fetalHeartRateBpm: number,
): AdmissionSpec['observations'][number] {
  return {
    minutesAgo,
    maternal: { systolicBp, diastolicBp, pulseRateBpm, temperatureCelsius },
    fetal: { fetalHeartRateBpm, variability: 'Moderate', liquorStatus: AmnioticFluid.CLEAR },
  };
}

const ESCALATION_TEST_PATIENTS: Omit<AdmissionSpec, 'bedNumber'>[] = [
  {
    fullName: 'Dinithi Abeysekara',
    nic: '199856707891',
    contactPhone: '+94 77 555 0107',
    category: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 39,
    riskFlags: [],
    nurse: 'nurse',
    doctor: 'doctor',
    observations: [stableObservation(25, 114, 72, 82, 36.8, 140)],
  },
  {
    fullName: 'Malsha Ranasinghe',
    nic: '199673408902',
    contactPhone: '+94 71 555 0108',
    category: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 38,
    riskFlags: [],
    nurse: 'nurse',
    doctor: 'doctor',
    observations: [stableObservation(20, 118, 76, 86, 36.9, 146)],
  },
  {
    fullName: 'Yasodha Herath',
    nic: '200158909013',
    contactPhone: '+94 76 555 0109',
    category: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 40,
    riskFlags: [],
    nurse: 'nurse',
    doctor: 'doctor',
    observations: [stableObservation(15, 110, 70, 78, 36.7, 136)],
  },
  {
    fullName: 'Piyumi Jayawardena',
    nic: '199462300124',
    contactPhone: '+94 75 555 0110',
    category: AdmissionCategory.NORMAL_DELIVERY,
    gestationWeeks: 39,
    riskFlags: [],
    nurse: 'nurse',
    doctor: 'doctor',
    observations: [stableObservation(10, 116, 74, 80, 36.8, 142)],
  },
];

async function findStaff(username: string): Promise<User> {
  const user = await AppDataSource.getRepository(User).findOne({
    where: { username: ILike(username), isActive: true },
    relations: ['role'],
  });
  if (!user) {
    throw new Error(`${username} not found. Run "pnpm --filter @lrms/api db:seed:demo" first.`);
  }
  return user;
}

async function isAlreadyAdmitted(nic: string): Promise<boolean> {
  const nicIndex = blindIndexService.computeBlindIndex(nic, 'nic');
  const match = nicIndex ? await findPatientByNicBlindIndex(nicIndex) : null;
  if (!match) return false;
  const count = await AppDataSource.getRepository(Admission).count({
    where: { patientId: match.patient.id, status: AdmissionStatus.ADMITTED },
  });
  return count > 0;
}

// Same conditions triage enforces, so a listed bed is not rejected halfway through a run.
async function findFreeBeds(wardId: string): Promise<Bed[]> {
  const beds = await AppDataSource.getRepository(Bed).find({
    where: {
      wardId,
      functioningStatus: BedFunctioningStatus.FUNCTIONING,
      occupancyStatus: BedOccupancyStatus.AVAILABLE,
      cleaningStatus: BedCleaningStatus.CLEAN,
    },
    order: { bedNumber: 'ASC' },
  });
  const open = await AppDataSource.getRepository(BedAllocationHistory).find({
    where: { releasedAt: IsNull() },
  });
  const allocated = new Set(open.map((a) => a.bedId));
  return beds.filter((bed) => !allocated.has(bed.id));
}

async function run(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo admissions must not be added in production.');
  }

  await initializeDatabase();

  const ward = await AppDataSource.getRepository(Ward).findOne({ where: { code: WARD_CODE } });
  if (!ward) {
    throw new Error(`Ward ${WARD_CODE} not found. Run "pnpm --filter @lrms/api db:seed" first.`);
  }

  const nurse = await findStaff(NURSE_USERNAME);
  const doctor = await findStaff(DOCTOR_USERNAME);

  const patients = process.argv.includes('--escalation-test') ? ESCALATION_TEST_PATIENTS : PATIENTS;
  const pending: typeof patients = [];
  for (const patient of patients) {
    if (await isAlreadyAdmitted(patient.nic)) {
      console.log(`  skipped ${patient.fullName}: already admitted`);
    } else {
      pending.push(patient);
    }
  }

  const freeBeds = await findFreeBeds(ward.id);
  if (pending.length > 0 && freeBeds.length > 0) {
    const adminReq = toRequestUser(await loadAdmin());
    await ensureWardRoster(ward, [nurse, doctor], adminReq);
    await ensureOnDutyShift(ward, [nurse, doctor], adminReq);
  }

  const staff = new Map([
    ['nurse', nurse],
    ['doctor', doctor],
  ]);

  for (const [index, bed] of freeBeds.slice(0, pending.length).entries()) {
    const patient = pending[index]!;
    const admission = await ensureAdmission(
      { ...patient, bedNumber: bed.bedNumber },
      staff,
      new Map([[bed.bedNumber, bed]]),
    );
    console.log(`  ${admission.admissionReferenceId}  ${bed.bedNumber}  ${patient.fullName}`);
  }

  const notAdded = pending.slice(freeBeds.length);
  if (notAdded.length > 0) {
    console.log(
      `
No free bed left, so ${notAdded.length} patient(s) were not added: ` +
        `${notAdded.map((p) => p.fullName).join(', ')}.
` +
        'Discharge a patient and mark the bed cleaned, then run this again.',
    );
  }

  await AppDataSource.destroy();
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(
      '[FATAL] Adding demo admissions failed:',
      err instanceof Error ? err.message : err,
    );
    process.exit(1);
  });
