import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AdmissionStatus,
  EmergencyResponseCategory,
  EmergencyResponseStatus,
  NotificationPriority,
  NotificationType,
  UserRole,
} from '@lrms/shared';
import { Admission } from '../../src/database/entities/Admission.js';
import { EmergencyResponse } from '../../src/database/entities/EmergencyResponse.js';
import { User } from '../../src/database/entities/User.js';
import { AuditLog } from '../../src/database/entities/AuditLog.js';
import type { RequestUser } from '../../src/common/middleware/auth.middleware.js';
import {
  asDataSource,
  createFakeDataSource,
  createFakeManager,
  makeEntity,
  type FakeManager,
} from './helpers/fake-entity-manager.js';

const mocks = vi.hoisted(() => ({
  recordEvent: vi.fn(async () => undefined),
  dispatchNow: vi.fn(async () => undefined),
}));

vi.mock('../../src/config/database.js', () => ({ AppDataSource: {} }));
vi.mock('../../src/modules/realtime/outbox.service.js', () => ({
  outboxService: { recordEvent: mocks.recordEvent },
}));
vi.mock('../../src/modules/realtime/notification-dispatcher.service.js', () => ({
  notificationDispatcherService: { dispatchNow: mocks.dispatchNow },
}));
vi.mock('../../src/modules/clinical-care/clinical-care.dto.js', () => ({
  toEmergencyResponseDto: (row: object) => ({ ...row }),
}));

import { EmergencyResponseService } from '../../src/modules/clinical-care/emergency-response.service.js';

const ADMISSION_ID = 'adm-1';
const nurse = { id: 'nurse-1', role: UserRole.NURSE_STAFF } as unknown as RequestUser;
const doctor = { id: 'doc-1', role: UserRole.DOCTOR } as unknown as RequestUser;

let tm: FakeManager;
let service: EmergencyResponseService;
let admission: Admission | null;
let response: EmergencyResponse | null;
let responder: User | null;

function makeResponse(status: EmergencyResponseStatus) {
  return makeEntity(EmergencyResponse, {
    id: 'er-1',
    admissionId: ADMISSION_ID,
    responseReferenceId: 'ER-202612-0001',
    category: EmergencyResponseCategory.MATERNAL_EMERGENCY,
    status,
  });
}

function events() {
  return mocks.recordEvent.mock.calls.map(
    (call) => (call as unknown[])[1] as { eventType: string; payload: Record<string, unknown> },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  tm = createFakeManager();
  const dataSource = createFakeDataSource(tm);
  dataSource.getRepository.mockImplementation(() => ({ count: async () => 0 }));
  service = new EmergencyResponseService(asDataSource(dataSource));

  admission = makeEntity(Admission, { id: ADMISSION_ID, status: AdmissionStatus.ADMITTED });
  response = makeResponse(EmergencyResponseStatus.INITIATED);
  responder = makeEntity(User, { id: 'doc-1' });

  tm.onFindOne(Admission, () => admission);
  tm.onFindOne(User, () => responder);
  tm.onFindOne(EmergencyResponse, (opts) => {
    const id = (opts as { where: { id: string } }).where.id;
    return tm.savedOf(EmergencyResponse).find((r) => r.id === id) ?? response;
  });
});

describe('initiateEmergencyResponse', () => {
  const payload = {
    category: EmergencyResponseCategory.MATERNAL_EMERGENCY,
    clinicalReason: 'Postpartum haemorrhage',
    assignedResponderUserId: 'doc-1',
  };

  it('starts the response and sends an emergency-priority alert', async () => {
    await service.initiateEmergencyResponse(ADMISSION_ID, payload, nurse);

    const [saved] = tm.savedOf(EmergencyResponse);
    expect(saved).toMatchObject({
      status: EmergencyResponseStatus.INITIATED,
      initiatedByUserId: 'nurse-1',
      responseReferenceId: expect.stringMatching(/^ER-\d{6}-0001$/),
    });
    expect(tm.savedOf(AuditLog)[0].action).toBe('EMERGENCY_RESPONSE_INITIATED');
    expect(events()[0]).toMatchObject({
      eventType: NotificationType.EMERGENCY_RESPONSE_INITIATED,
      payload: expect.objectContaining({
        priority: NotificationPriority.EMERGENCY,
        assignedResponderUserId: 'doc-1',
      }),
    });
    expect(mocks.dispatchNow).toHaveBeenCalled();
  });

  it('refuses an unknown responder or a missing admission', async () => {
    responder = null;
    await expect(service.initiateEmergencyResponse(ADMISSION_ID, payload, nurse)).rejects.toThrow(
      'Assigned responder user not found',
    );
    admission = null;
    await expect(service.initiateEmergencyResponse(ADMISSION_ID, payload, nurse)).rejects.toThrow(
      'Admission episode not found',
    );
    expect(tm.savedOf(EmergencyResponse)).toHaveLength(0);
  });
});

describe('acknowledgeEmergencyResponse', () => {
  it('records who acknowledged and when', async () => {
    await service.acknowledgeEmergencyResponse('er-1', { actionNotes: 'On my way' }, doctor);
    expect(response).toMatchObject({
      status: EmergencyResponseStatus.ACKNOWLEDGED,
      acknowledgedByUserId: 'doc-1',
      actionNotes: 'On my way',
    });
    expect(response?.acknowledgedAt).toBeInstanceOf(Date);
    expect(events()[0].eventType).toBe(NotificationType.EMERGENCY_RESPONSE_ACKNOWLEDGED);
  });

  it('cannot be acknowledged twice', async () => {
    response = makeResponse(EmergencyResponseStatus.ACKNOWLEDGED);
    await expect(service.acknowledgeEmergencyResponse('er-1', {}, doctor)).rejects.toThrow(
      /only INITIATED/,
    );
  });

  it('throws for an unknown response', async () => {
    response = null;
    await expect(service.acknowledgeEmergencyResponse('nope', {}, doctor)).rejects.toThrow(
      'Emergency response not found',
    );
  });
});

describe('transitionEmergencyResponse', () => {
  it('resolving stamps the time and tells the team', async () => {
    response = makeResponse(EmergencyResponseStatus.IN_PROGRESS);
    await service.transitionEmergencyResponse(
      'er-1',
      { targetStatus: EmergencyResponseStatus.RESOLVED, resolutionNotes: 'Bleeding controlled' },
      doctor,
    );
    expect(response.resolvedAt).toBeInstanceOf(Date);
    expect(tm.savedOf(AuditLog)[0]).toMatchObject({
      action: 'EMERGENCY_RESPONSE_RESOLVED',
      details: expect.objectContaining({
        fromStatus: EmergencyResponseStatus.IN_PROGRESS,
        toStatus: EmergencyResponseStatus.RESOLVED,
      }),
    });
    expect(events()[0]).toMatchObject({
      eventType: NotificationType.EMERGENCY_RESPONSE_RESOLVED,
      payload: expect.objectContaining({ reason: 'Bleeding controlled' }),
    });
  });

  it('moving to in progress is audited without an alert', async () => {
    response = makeResponse(EmergencyResponseStatus.ACKNOWLEDGED);
    await service.transitionEmergencyResponse(
      'er-1',
      { targetStatus: EmergencyResponseStatus.IN_PROGRESS, actionNotes: 'Uterotonics given' },
      doctor,
    );
    expect(response).toMatchObject({
      status: EmergencyResponseStatus.IN_PROGRESS,
      actionNotes: 'Uterotonics given',
    });
    expect(tm.savedOf(AuditLog)[0].action).toBe('EMERGENCY_RESPONSE_TRANSITIONED');
    expect(events()).toHaveLength(0);
  });

  it('refuses skipping acknowledgement and reopening a finished response', async () => {
    await expect(
      service.transitionEmergencyResponse(
        'er-1',
        { targetStatus: EmergencyResponseStatus.RESOLVED },
        doctor,
      ),
    ).rejects.toThrow(/Invalid state transition/);

    response = makeResponse(EmergencyResponseStatus.RESOLVED);
    await expect(
      service.transitionEmergencyResponse(
        'er-1',
        { targetStatus: EmergencyResponseStatus.IN_PROGRESS },
        doctor,
      ),
    ).rejects.toThrow(/Invalid state transition/);
  });

  it('an initiated response can still be cancelled', async () => {
    await service.transitionEmergencyResponse(
      'er-1',
      { targetStatus: EmergencyResponseStatus.CANCELLED },
      nurse,
    );
    expect(response?.status).toBe(EmergencyResponseStatus.CANCELLED);
  });
});
