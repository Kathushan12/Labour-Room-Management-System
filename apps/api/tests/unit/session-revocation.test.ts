import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  byHash: null as Record<string, unknown> | null,
  current: null as Record<string, unknown> | null,
  findById: null as Record<string, unknown> | null,
  activeInFamily: 0,
  saved: [] as unknown[],
  updates: [] as unknown[][],
  familyRevoked: [] as unknown[],
}));
const removeForSessionFamily = vi.hoisted(() => vi.fn());

vi.mock('../../src/config/env.js', () => ({
  env: { SESSION_IDLE_TIMEOUT_MINUTES: 60, SESSION_ABSOLUTE_TIMEOUT_HOURS: 12 },
}));
vi.mock('../../src/common/logging/logger.js', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock('../../src/modules/push/push-subscription.service.js', () => ({
  pushSubscriptionService: { removeForSessionFamily },
}));
vi.mock('../../src/config/database.js', () => {
  const queryBuilder = {
    where: () => queryBuilder,
    andWhere: () => queryBuilder,
    getCount: async () => db.activeInFamily,
  };
  const repo = {
    create: (data: Record<string, unknown>) => ({ id: 'created', ...data }),
    save: async (row: unknown) => {
      db.saved.push(row);
      return row;
    },
    findOne: async () => db.findById,
    update: async (...args: unknown[]) => {
      db.updates.push(args);
    },
    createQueryBuilder: () => queryBuilder,
  };
  const updateBuilder = {
    update: () => updateBuilder,
    set: () => updateBuilder,
    where: (_sql: string, params: unknown) => {
      db.familyRevoked.push(params);
      return updateBuilder;
    },
    execute: async () => undefined,
  };
  return {
    AppDataSource: {
      getRepository: () => repo,
      transaction: async (fn: (tm: unknown) => unknown) =>
        fn({
          findOne: async (_entity: unknown, opts: { where: Record<string, unknown> }) =>
            'tokenHash' in opts.where ? db.byHash : db.current,
          create: (_entity: unknown, data: Record<string, unknown>) => ({ id: 'audit', ...data }),
          save: async (row: unknown) => {
            db.saved.push(row);
            return row;
          },
          createQueryBuilder: () => updateBuilder,
        }),
    },
  };
});

const session = await import('../../src/services/session.service.js');

const NOW = Date.now();
const rotated = (revokedAgoMs: number, replaced = true) => ({
  id: 'old',
  userId: 'nurse-1',
  familyId: 'family-1',
  isRevoked: true,
  revokedAt: new Date(NOW - revokedAgoMs),
  replacedBySessionId: replaced ? 'new' : null,
  sessionStartedAt: new Date(NOW - 60_000),
  expiresAt: new Date(NOW + 60_000),
});

beforeEach(() => {
  Object.assign(db, {
    byHash: null,
    current: null,
    findById: null,
    activeInFamily: 0,
    saved: [],
    updates: [],
    familyRevoked: [],
  });
  removeForSessionFamily.mockClear();
});

describe('creating a session', () => {
  it('stores only the hash of a fresh 256-bit token in a new family', async () => {
    const result = await session.createSession('nurse-1');
    expect(result.rawRefreshToken).toMatch(/^[0-9a-f]{64}$/);
    expect(result.session).toMatchObject({
      userId: 'nurse-1',
      isRevoked: false,
      tokenHash: session.hashRefreshToken(result.rawRefreshToken),
    });
    expect(result.session.familyId).toMatch(/^[0-9a-f-]{36}$/);
    expect((await session.createSession('nurse-1', 'family-9')).session.familyId).toBe('family-9');
  });

  it('keeps the refresh cookie until the 12-hour limit and at least one second', () => {
    const started = new Date(NOW - 11 * 60 * 60 * 1000);
    const maxAge = session.getRefreshCookieMaxAgeMs({ sessionStartedAt: started } as never);
    expect(maxAge).toBeGreaterThan(59 * 60 * 1000);
    expect(maxAge).toBeLessThanOrEqual(60 * 60 * 1000);
    const old = new Date(NOW - 13 * 60 * 60 * 1000);
    expect(session.getRefreshCookieMaxAgeMs({ sessionStartedAt: old } as never)).toBe(1000);
  });
});

describe('rotating a refresh token', () => {
  it('rejects a missing or unknown token', async () => {
    await expect(session.rotateSession('')).rejects.toMatchObject({
      code: 'INVALID_REFRESH_TOKEN',
    });
    await expect(session.rotateSession('unknown')).rejects.toMatchObject({
      code: 'INVALID_REFRESH_TOKEN',
    });
  });

  it('treats a signed-out session as ended', async () => {
    db.byHash = rotated(0, false);
    await expect(session.rotateSession('raw')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('hands a concurrent refresh the current session without a new cookie', async () => {
    db.byHash = rotated(5_000);
    db.current = { id: 'new', expiresAt: new Date(NOW + 60_000) };
    await expect(session.rotateSession('raw')).resolves.toEqual({
      session: db.current,
      rawRefreshToken: null,
    });
  });

  it('ends the session when the grace window finds no live session', async () => {
    db.byHash = rotated(5_000);
    db.current = { id: 'new', expiresAt: new Date(NOW - 1) };
    await expect(session.rotateSession('raw')).rejects.toMatchObject({ code: 'SESSION_REVOKED' });
  });

  it('revokes the whole family and logs the incident when an old token is replayed', async () => {
    db.byHash = rotated(session.REFRESH_REUSE_GRACE_MS + 1_000);
    await expect(session.rotateSession('raw', '10.0.0.7')).rejects.toMatchObject({
      code: 'REFRESH_TOKEN_REUSE_DETECTED',
    });
    expect(db.familyRevoked).toEqual([{ familyId: 'family-1' }]);
    expect(removeForSessionFamily).toHaveBeenCalledWith('family-1', expect.anything());
    expect(db.saved).toContainEqual(
      expect.objectContaining({ action: 'REFRESH_TOKEN_REUSE_DETECTED', ipAddress: '10.0.0.7' }),
    );
  });
});

describe('access tokens tied to a session', () => {
  it('is inactive when the session row is gone', async () => {
    await expect(session.isAccessSessionActive('missing')).resolves.toBe(false);
  });

  it('follows the expiry of a live session', async () => {
    db.findById = { isRevoked: false, expiresAt: new Date(NOW + 60_000) };
    await expect(session.isAccessSessionActive('s')).resolves.toBe(true);
    db.findById = { isRevoked: false, expiresAt: new Date(NOW - 60_000) };
    await expect(session.isAccessSessionActive('s')).resolves.toBe(false);
  });

  it('ends with logout but survives a rotation while the family is alive', async () => {
    db.findById = { isRevoked: true, replacedBySessionId: null };
    await expect(session.isAccessSessionActive('s')).resolves.toBe(false);
    db.findById = { isRevoked: true, replacedBySessionId: 'new', familyId: 'family-1' };
    db.activeInFamily = 1;
    await expect(session.isAccessSessionActive('s')).resolves.toBe(true);
    db.activeInFamily = 0;
    await expect(session.isAccessSessionActive('s')).resolves.toBe(false);
  });
});

describe('revoking sessions', () => {
  it('revokes one session, a family or every session of a user', async () => {
    await session.revokeSession('s-1');
    await session.revokeFamily('family-1');
    await session.revokeAllUserSessions('nurse-1');
    expect(db.updates.map(([where]) => where)).toEqual([
      { id: 's-1' },
      { familyId: 'family-1', isRevoked: false },
      { userId: 'nurse-1' },
    ]);
    for (const [, change] of db.updates) {
      expect(change).toMatchObject({ isRevoked: true, revokedAt: expect.any(Date) });
    }
  });
});
