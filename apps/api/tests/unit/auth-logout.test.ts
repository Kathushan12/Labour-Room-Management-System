import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

const mocks = vi.hoisted(() => ({
  findSession: vi.fn(),
  saveAudit: vi.fn(),
  revokeFamily: vi.fn(),
  removeForSessionFamily: vi.fn(),
  removeAllForUser: vi.fn(),
  disconnectUserSessions: vi.fn(),
}));

vi.mock('../../src/config/database.js', () => ({
  AppDataSource: {
    getRepository: () => ({
      findOne: mocks.findSession,
      create: (data: object) => data,
      save: mocks.saveAudit,
    }),
  },
}));
vi.mock('../../src/services/session.service.js', () => ({
  hashRefreshToken: (raw: string) => `hash-of-${raw}`,
  revokeFamily: mocks.revokeFamily,
  createSession: vi.fn(),
  rotateSession: vi.fn(),
  generateRawRefreshToken: vi.fn(),
  buildSessionWindow: vi.fn(),
  getRefreshCookieMaxAgeMs: vi.fn(),
}));
vi.mock('../../src/modules/push/push-subscription.service.js', () => ({
  pushSubscriptionService: {
    removeForSessionFamily: mocks.removeForSessionFamily,
    removeAllForUser: mocks.removeAllForUser,
  },
}));
vi.mock('../../src/modules/realtime/realtime.server.js', () => ({
  disconnectUserSessions: mocks.disconnectUserSessions,
}));

const { logout } = await import('../../src/controllers/auth.controller.js');

function fakeResponse() {
  const res = {
    cookie: vi.fn(),
    clearCookie: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
  };
  res.status.mockReturnValue(res);
  return res;
}

async function runLogout(cookies: Record<string, string>) {
  const req = { cookies, ip: '10.0.0.5', socket: {}, id: 'r1' } as unknown as Request;
  const res = fakeResponse();
  const next = vi.fn() as unknown as NextFunction;
  await logout(req, res as unknown as Response, next);
  return { res, next };
}

describe('logout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.disconnectUserSessions.mockResolvedValue(undefined);
  });

  it('removes the push subscriptions of the signed-out session only', async () => {
    mocks.findSession.mockResolvedValue({
      id: 'session-1',
      userId: 'doctor-1',
      familyId: 'family-1',
    });

    const { res, next } = await runLogout({ refreshToken: 'raw-token' });

    expect(mocks.findSession).toHaveBeenCalledWith({ where: { tokenHash: 'hash-of-raw-token' } });
    expect(mocks.revokeFamily).toHaveBeenCalledWith('family-1');
    expect(mocks.removeForSessionFamily).toHaveBeenCalledWith('family-1');
    expect(mocks.removeAllForUser).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
    expect(next).not.toHaveBeenCalled();
  });

  it('touches no subscriptions when there is no session to sign out', async () => {
    const { res } = await runLogout({});

    expect(mocks.removeForSessionFamily).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
