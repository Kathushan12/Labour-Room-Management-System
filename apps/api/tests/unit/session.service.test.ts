import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  session: null as Record<string, unknown> | null,
  saved: [] as unknown[],
}));

vi.mock('../../src/config/env.js', () => ({
  env: { SESSION_IDLE_TIMEOUT_MINUTES: 60, SESSION_ABSOLUTE_TIMEOUT_HOURS: 12 },
}));
vi.mock('../../src/common/logging/logger.js', () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock('../../src/config/database.js', () => ({
  AppDataSource: {
    transaction: async (fn: (tm: unknown) => unknown) =>
      fn({
        findOne: async () => db.session,
        create: (_entity: unknown, data: Record<string, unknown>) => ({
          id: 'new-session',
          ...data,
        }),
        save: async (row: unknown) => {
          db.saved.push(row);
          return row;
        },
      }),
  },
}));
vi.mock('../../src/modules/push/push-subscription.service.js', () => ({
  pushSubscriptionService: { removeForSessionFamily: vi.fn() },
}));

const { buildSessionWindow, rotateSession } = await import('../../src/services/session.service.js');

const LOGIN = new Date('2026-12-06T02:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

function liveSession(expiresAt: Date) {
  return {
    id: 'session-1',
    userId: 'nurse-1',
    familyId: 'family-1',
    isRevoked: false,
    replacedBySessionId: null,
    revokedAt: null,
    sessionStartedAt: LOGIN,
    expiresAt,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  db.saved = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe('session limits (REQ-1.5)', () => {
  it('expires an unused session 60 minutes after the last activity', () => {
    vi.setSystemTime(new Date(LOGIN.getTime() + 2 * HOUR));
    const window = buildSessionWindow(LOGIN);
    expect(window.expiresAt.getTime()).toBe(LOGIN.getTime() + 2 * HOUR + 60 * MINUTE);
  });

  it('never extends a session past 12 hours from sign-in', () => {
    vi.setSystemTime(new Date(LOGIN.getTime() + 11 * HOUR + 30 * MINUTE));
    const window = buildSessionWindow(LOGIN);
    expect(window.expiresAt.getTime()).toBe(LOGIN.getTime() + 12 * HOUR);
  });

  it('signs the user out after 60 idle minutes', async () => {
    db.session = liveSession(new Date(LOGIN.getTime() + HOUR));
    vi.setSystemTime(new Date(LOGIN.getTime() + HOUR + MINUTE));
    await expect(rotateSession('raw-token')).rejects.toMatchObject({
      code: 'SESSION_IDLE_TIMEOUT',
    });
    expect(db.session.isRevoked).toBe(true);
  });

  it('signs the user out at 12 hours even while active', async () => {
    db.session = liveSession(new Date(LOGIN.getTime() + 12 * HOUR + 30 * MINUTE));
    vi.setSystemTime(new Date(LOGIN.getTime() + 12 * HOUR));
    await expect(rotateSession('raw-token')).rejects.toMatchObject({
      code: 'SESSION_ABSOLUTE_TIMEOUT',
    });
  });

  it('keeps an active session going and moves the idle limit forward', async () => {
    db.session = liveSession(new Date(LOGIN.getTime() + HOUR));
    vi.setSystemTime(new Date(LOGIN.getTime() + 50 * MINUTE));
    const result = await rotateSession('raw-token');
    expect(result.rawRefreshToken).toEqual(expect.any(String));
    expect(result.session.expiresAt.getTime()).toBe(LOGIN.getTime() + 110 * MINUTE);
    expect(result.session.sessionStartedAt).toEqual(LOGIN);
  });
});
