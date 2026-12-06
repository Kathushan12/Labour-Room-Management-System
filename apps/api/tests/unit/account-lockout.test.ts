import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  attempts: 0,
  lockedUntil: null as Date | null,
  update: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => {
  const builder = {
    update: () => builder,
    set: () => builder,
    where: () => builder,
    execute: async () => {
      store.attempts += 1;
    },
  };
  return {
    AppDataSource: {
      getRepository: () => ({
        createQueryBuilder: () => builder,
        findOne: async () => ({ id: 'user-1', failedLoginAttempts: store.attempts }),
        update: store.update.mockImplementation(
          async (
            _where: unknown,
            values: { failedLoginAttempts: number; lockedUntil: Date | null },
          ) => {
            store.attempts = values.failedLoginAttempts;
            store.lockedUntil = values.lockedUntil;
          },
        ),
      }),
    },
  };
});

import {
  LOCKOUT_MINUTES,
  MAX_FAILED_LOGIN_ATTEMPTS,
  clearFailedLogins,
  formatLockoutMessage,
  getLockoutRemainingSeconds,
  registerFailedLogin,
} from '../../src/services/account-lockout.service.js';

const NOW = new Date('2026-12-06T08:00:00Z');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  store.attempts = 0;
  store.lockedUntil = null;
  store.update.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('registerFailedLogin (REQ-1.4)', () => {
  it('counts down the remaining attempts without locking', async () => {
    for (let i = 1; i < MAX_FAILED_LOGIN_ATTEMPTS; i++) {
      const outcome = await registerFailedLogin('user-1');
      expect(outcome).toEqual({
        locked: false,
        remainingAttempts: MAX_FAILED_LOGIN_ATTEMPTS - i,
        retryAfterSeconds: 0,
      });
    }
    expect(store.lockedUntil).toBeNull();
  });

  it(`locks for ${LOCKOUT_MINUTES} minutes on the fifth failure and resets the counter`, async () => {
    store.attempts = MAX_FAILED_LOGIN_ATTEMPTS - 1;
    const outcome = await registerFailedLogin('user-1');

    expect(outcome).toEqual({
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: LOCKOUT_MINUTES * 60,
    });
    expect(store.lockedUntil?.getTime()).toBe(NOW.getTime() + LOCKOUT_MINUTES * 60_000);
    expect(store.attempts).toBe(0);
  });
});

describe('getLockoutRemainingSeconds', () => {
  it('is zero for an account that was never locked or whose lock has passed', () => {
    expect(getLockoutRemainingSeconds({ lockedUntil: null })).toBe(0);
    expect(getLockoutRemainingSeconds({ lockedUntil: new Date(NOW.getTime() - 1000) })).toBe(0);
  });

  it('rounds a running lock up to whole seconds', () => {
    expect(getLockoutRemainingSeconds({ lockedUntil: new Date(NOW.getTime() + 1500) })).toBe(2);
  });
});

describe('clearFailedLogins', () => {
  it('skips the write when there is nothing to clear', async () => {
    await clearFailedLogins({ id: 'user-1', failedLoginAttempts: 0, lockedUntil: null });
    expect(store.update).not.toHaveBeenCalled();
  });

  it('clears the counter and the lock after a successful sign-in', async () => {
    store.attempts = 3;
    await clearFailedLogins({ id: 'user-1', failedLoginAttempts: 3, lockedUntil: null });
    expect(store.update).toHaveBeenCalledWith(
      { id: 'user-1' },
      { failedLoginAttempts: 0, lockedUntil: null },
    );
  });
});

describe('formatLockoutMessage', () => {
  it('never says less than one minute and uses the right plural', () => {
    expect(formatLockoutMessage(10)).toContain('1 minute.');
    expect(formatLockoutMessage(LOCKOUT_MINUTES * 60)).toContain(`${LOCKOUT_MINUTES} minutes.`);
  });
});
