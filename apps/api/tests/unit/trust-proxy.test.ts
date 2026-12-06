import { describe, expect, it, vi } from 'vitest';

const proxy = vi.hoisted(() => ({
  value: undefined as string | undefined,
  nodeEnv: 'test',
}));

vi.mock('../../src/config/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/config/env.js')>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, key) => {
        if (key === 'TRUST_PROXY') return proxy.value;
        if (key === 'NODE_ENV') return proxy.nodeEnv;
        return Reflect.get(target, key);
      },
    }),
  };
});

import { createApp } from '../../src/app.js';

describe('trust proxy', () => {
  it('ignores X-Forwarded-For in production unless a proxy is configured', () => {
    proxy.value = undefined;
    proxy.nodeEnv = 'production';
    expect(createApp().get('trust proxy')).toBe(false);
    proxy.nodeEnv = 'test';
  });

  it('trusts only loopback (the web server proxy) outside production when unset', () => {
    proxy.value = undefined;
    const trust = createApp().get('trust proxy fn') as (addr: string, hop: number) => boolean;
    expect(trust('127.0.0.1', 0)).toBe(true);
    expect(trust('192.168.1.40', 0)).toBe(false);
  });

  it('accepts a hop count or an address list', () => {
    proxy.value = '1';
    expect(createApp().get('trust proxy')).toBe(1);
    proxy.value = 'loopback';
    expect(createApp().get('trust proxy')).toBe('loopback');
  });

  it('trusts only the configured number of proxy hops', () => {
    proxy.value = '1';
    const trust = createApp().get('trust proxy fn') as (addr: string, hop: number) => boolean;
    expect(trust('10.0.0.1', 0)).toBe(true);
    expect(trust('10.0.0.2', 1)).toBe(false);
  });
});
