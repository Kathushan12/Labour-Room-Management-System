import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ NODE_ENV: 'development', WEB_ORIGIN: 'https://10.53.0.20:5173' }));
vi.mock('../../src/config/env.js', () => ({ env }));

import { isAllowedWebOrigin } from '../../src/common/web-origin.js';

describe('Web origin check', () => {
  beforeEach(() => {
    env.NODE_ENV = 'development';
    env.WEB_ORIGIN = 'https://10.53.0.20:5173';
  });

  it.each([
    'https://10.53.0.20:5173',
    'https://localhost:5173',
    'https://127.0.0.1:5173',
    'http://localhost:5173',
    'https://192.168.1.40:5173',
    'https://172.20.10.3:5173',
  ])('accepts %s in development', (origin) => {
    expect(isAllowedWebOrigin(origin)).toBe(true);
  });

  it('accepts the address the request was sent to in development', () => {
    expect(isAllowedWebOrigin('https://ward-pc.local:5173', 'ward-pc.local:5173')).toBe(true);
    expect(isAllowedWebOrigin('https://ward-pc.local:5173', 'other-pc.local:5173')).toBe(false);
  });

  it.each([
    'https://localhost:4000',
    'https://evil.example:5173',
    'https://10.53.0.20.evil.example:5173',
    'null',
  ])('rejects %s in development', (origin) => {
    expect(isAllowedWebOrigin(origin)).toBe(false);
  });

  it('accepts localhost on the web port when WEB_ORIGIN is plain http', () => {
    env.WEB_ORIGIN = 'http://localhost:5173';
    expect(isAllowedWebOrigin('https://localhost:5173')).toBe(true);
  });

  describe('in production', () => {
    beforeEach(() => {
      env.NODE_ENV = 'production';
      env.WEB_ORIGIN = 'https://lrms.example.lk/';
    });

    it('accepts only WEB_ORIGIN', () => {
      expect(isAllowedWebOrigin('https://lrms.example.lk')).toBe(true);
    });

    it.each([
      'https://localhost:5173',
      'https://127.0.0.1:5173',
      'https://192.168.1.40:5173',
      'http://lrms.example.lk',
      'https://lrms.example.lk.evil.example',
    ])('rejects %s', (origin) => {
      expect(isAllowedWebOrigin(origin)).toBe(false);
    });

    it('does not accept an origin just because it matches the Host header', () => {
      expect(isAllowedWebOrigin('https://192.168.1.40:5173', '192.168.1.40:5173')).toBe(false);
    });
  });
});
