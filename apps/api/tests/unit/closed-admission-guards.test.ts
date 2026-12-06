import { describe, expect, it, vi } from 'vitest';
import { AdmissionStatus, EmergencyResponseCategory, UserRole } from '@lrms/shared';
import { Admission } from '../../src/database/entities/index.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import { ClinicalCarePlanService } from '../../src/modules/clinical-care/clinical-care-plan.service.js';
import { EmergencyResponseService } from '../../src/modules/clinical-care/emergency-response.service.js';
import { SurgicalReviewService } from '../../src/modules/clinical-care/surgical-review.service.js';
import {
  asDataSource,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
} from './helpers/fake-entity-manager.js';

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/modules/realtime/outbox.service.js', () => ({
  outboxService: { recordEvent: vi.fn() },
}));
vi.mock('../../src/modules/realtime/notification-dispatcher.service.js', () => ({
  notificationDispatcherService: { dispatchNow: () => Promise.resolve() },
}));

const doctor = { id: 'doctor-1', role: UserRole.DOCTOR, permissions: [] } as unknown as RequestUser;

function dataSourceFor(status: AdmissionStatus) {
  const tm = createFakeManager().onFindOne(Admission, () =>
    makeEntity(Admission, { id: 'admission-1', status }),
  );
  return { tm, dataSource: asDataSource(createFakeDataSource(tm)) };
}

describe('clinical records on a closed admission', () => {
  for (const status of [AdmissionStatus.DISCHARGED, AdmissionStatus.TRANSFERRED]) {
    it(`refuses a new care plan when the admission is ${status}`, async () => {
      const { tm, dataSource } = dataSourceFor(status);
      await expect(
        new ClinicalCarePlanService(dataSource).createCarePlan(
          'admission-1',
          {
            title: 'Plan',
            assessmentSummary: 'Assessment summary',
            objectives: 'Objectives',
            plannedActions: 'Actions',
          },
          doctor,
        ),
      ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
      expect(tm.save).not.toHaveBeenCalled();
    });

    it(`refuses an emergency response when the admission is ${status}`, async () => {
      const { tm, dataSource } = dataSourceFor(status);
      await expect(
        new EmergencyResponseService(dataSource).initiateEmergencyResponse(
          'admission-1',
          {
            category: Object.values(EmergencyResponseCategory)[0],
            clinicalReason: 'Sudden maternal collapse',
          },
          doctor,
        ),
      ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
      expect(tm.save).not.toHaveBeenCalled();
    });

    it(`refuses a surgical review when the admission is ${status}`, async () => {
      const { tm, dataSource } = dataSourceFor(status);
      await expect(
        new SurgicalReviewService(dataSource).requestSurgicalReview(
          'admission-1',
          { clinicalIndication: 'Failure to progress' },
          doctor,
        ),
      ).rejects.toMatchObject({ code: 'ADMISSION_NOT_ACTIVE' });
      expect(tm.save).not.toHaveBeenCalled();
    });
  }
});
