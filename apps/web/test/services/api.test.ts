import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  token: 'old-token' as string | null,
  csrf: 'csrf-1' as string | null,
  refresh: vi.fn(),
}));

vi.mock('../../src/services/auth-session.js', () => ({
  getAccessToken: () => session.token,
  getCsrfToken: () => session.csrf,
  refreshSession: session.refresh,
}));

import { env } from '../../src/config/env.js';
import { api, apiFetch, errorMessage, errorStatus } from '../../src/services/api.js';

const fetchMock = vi.fn();

function reply(status: number, body: unknown) {
  return Promise.resolve(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }),
  );
}

function sentHeaders(call = 0): Headers {
  return fetchMock.mock.calls[call][1].headers as Headers;
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  session.refresh.mockReset();
  session.token = 'old-token';
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
});

afterEach(() => vi.unstubAllGlobals());

describe('apiFetch', () => {
  it('sends the bearer token on reads and the CSRF token only on writes', async () => {
    fetchMock.mockImplementation(() => reply(200, { success: true, data: [] }));
    await apiFetch('/beds');
    expect(sentHeaders(0).get('Authorization')).toBe('Bearer old-token');
    expect(sentHeaders(0).get('X-CSRF-Token')).toBeNull();

    await apiFetch('/beds/1/clean', { method: 'POST' });
    expect(sentHeaders(1).get('X-CSRF-Token')).toBe('csrf-1');
    expect(fetchMock.mock.calls[1][1].credentials).toBe('include');
  });

  it('refuses to send a change while the device is offline (SAF-3)', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const res = await apiFetch('/admissions', { method: 'POST', body: '{}' });
    expect(res).toMatchObject({ success: false, error: { code: 'OFFLINE' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still allows reads while offline so cached pages can try', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    fetchMock.mockImplementation(() => reply(200, { success: true, data: 1 }));
    await apiFetch('/beds');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    fetchMock
      .mockImplementationOnce(() =>
        reply(401, { success: false, error: { code: 'TOKEN_EXPIRED' } }),
      )
      .mockImplementationOnce(() => reply(200, { success: true, data: 'ok' }));
    session.refresh.mockResolvedValue({ status: 'ok', accessToken: 'new-token' });

    const res = await apiFetch<string>('/admissions');
    expect(res).toMatchObject({ success: true, data: 'ok' });
    expect(session.refresh).toHaveBeenCalledTimes(1);
    expect(sentHeaders(1).get('Authorization')).toBe('Bearer new-token');
  });

  it('does not loop when the retry is also refused', async () => {
    fetchMock.mockImplementation(() =>
      reply(401, { success: false, error: { code: 'TOKEN_EXPIRED' } }),
    );
    session.refresh.mockResolvedValue({ status: 'ok', accessToken: 'new-token' });
    const res = await apiFetch('/admissions');
    expect(res.success).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never refreshes for the login call itself', async () => {
    fetchMock.mockImplementation(() =>
      reply(401, { success: false, error: { code: 'INVALID_CREDENTIALS' } }),
    );
    await apiFetch('/auth/login', { method: 'POST' });
    expect(session.refresh).not.toHaveBeenCalled();
  });

  it('turns a non-JSON reply into a readable error', async () => {
    fetchMock.mockImplementation(() => reply(502, '<html>Bad gateway</html>'));
    const res = await apiFetch('/beds');
    expect(res).toMatchObject({
      success: false,
      error: { code: 'INVALID_RESPONSE', message: expect.stringContaining('502') },
    });
  });
});

describe('api client errors', () => {
  it('throws with the server message and the real HTTP status', async () => {
    fetchMock.mockImplementation(() =>
      reply(403, { success: false, error: { code: 'ACCESS_DENIED', message: 'Not assigned' } }),
    );
    const err = await api.get('/admissions/1/care-plans').catch((e: unknown) => e);
    expect(errorStatus(err)).toBe(403);
    expect(errorMessage(err, 'fallback')).toBe('Not assigned');
  });

  it('builds query strings and skips empty parameters', async () => {
    fetchMock.mockImplementation(() => reply(200, { success: true, data: [] }));
    await api.get('/audit', { params: { page: 2, action: undefined, q: 'a b' } });
    expect(fetchMock.mock.calls[0][0]).toBe(`${env.API_BASE_URL}/audit?page=2&q=a+b`);
  });

  it('errorMessage falls back when nothing useful is available', () => {
    expect(errorMessage(new Error('boom'), 'fallback')).toBe('boom');
    expect(errorMessage('just a string', 'fallback')).toBe('fallback');
    expect(errorMessage(null, 'fallback')).toBe('fallback');
    expect(errorStatus(null)).toBeUndefined();
  });
});
