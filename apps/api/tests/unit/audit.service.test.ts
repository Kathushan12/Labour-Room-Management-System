import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';

const mocks = vi.hoisted(() => ({ result: [[], 0] as [object[], number], andWhere: vi.fn() }));

vi.mock('../../src/config/database.js', () => ({
  AppDataSource: {
    getRepository: () => {
      const qb = {
        leftJoinAndSelect: () => qb,
        orderBy: () => qb,
        skip: vi.fn(() => qb),
        take: () => qb,
        andWhere: mocks.andWhere.mockImplementation(() => qb),
        getManyAndCount: async () => mocks.result,
      };
      return { createQueryBuilder: () => qb };
    },
  },
}));

import { listAuditLogs } from '../../src/modules/audit/audit.service.js';

const entry = (details: Record<string, unknown> | null) => ({
  id: 'log-1',
  createdAt: new Date('2026-12-06T03:00:00Z'),
  userId: 'doc-1',
  user: { username: 'dr.perera', fullName: 'Dr Perera', role: { name: UserRole.DOCTOR } },
  action: 'SURGICAL_DECISION_RECORDED',
  entityName: 'SurgicalReview',
  entityId: 'sr-1',
  ipAddress: '10.0.0.5',
  details,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.result = [[], 0];
});

describe('listAuditLogs (REQ-1.10, REQ-9.6)', () => {
  it('hides free-text clinical notes from the admin view', async () => {
    mocks.result = [
      [
        entry({
          referenceId: 'SR-202612-0001',
          caesareanDecision: 'APPROVED_FOR_THEATRE',
          decisionRationale: 'Fetal distress, mother anxious',
          clinicalIndication: 'Failure to progress',
          resolutionNotes: 'x',
          actionNotes: 'x',
          changeReason: 'x',
          reviewNotes: 'x',
          handoverNotes: 'x',
          anaesthesiaNotes: 'x',
          notes: 'x',
          clinicalReason: 'x',
        }),
      ],
      1,
    ];
    const { items } = await listAuditLogs({ page: 1, limit: 20 });
    expect(items[0].details).toEqual({
      referenceId: 'SR-202612-0001',
      caesareanDecision: 'APPROVED_FOR_THEATRE',
    });
  });

  it('keeps the actor and the account-change reason', async () => {
    mocks.result = [[entry({ reason: 'Left the ward' }), entry(null)], 41];
    const result = await listAuditLogs({ page: 2, limit: 20 });
    expect(result.items[0]).toMatchObject({
      actorUsername: 'dr.perera',
      actorRole: UserRole.DOCTOR,
      createdAt: '2026-12-06T03:00:00.000Z',
      details: { reason: 'Left the ward' },
    });
    expect(result.items[1].details).toBeNull();
    expect(result.pagination).toEqual({ page: 2, limit: 20, total: 41, totalPages: 3 });
  });

  it('applies the action and date filters', async () => {
    await listAuditLogs({
      page: 1,
      limit: 20,
      action: 'USER_DEACTIVATED',
      fromDate: '2026-12-01',
      toDate: '2026-12-07',
    });
    expect(mocks.andWhere).toHaveBeenCalledWith('log.action = :action', {
      action: 'USER_DEACTIVATED',
    });
    expect(mocks.andWhere).toHaveBeenCalledTimes(3);
  });

  it('never reports zero pages', async () => {
    const result = await listAuditLogs({ page: 1, limit: 20 });
    expect(result.pagination.totalPages).toBe(1);
  });
});
