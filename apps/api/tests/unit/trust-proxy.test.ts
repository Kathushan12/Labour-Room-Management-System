import { describe, expect, it, vi } from 'vitest';

const proxy = vi.hoisted(() => ({ value: undefined as string | undefined }));

vi.mock('../../src/config/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/config/env.js')>();
  return {
    ...actual,
    env: new Proxy(actual.env, {
      get: (target, key) => (key === 'TRUST_PROXY' ? proxy.value : Reflect.get(target, key)),
    }),
  };
});

import { createApp } from '../../src/app.js';

describe('trust proxy', () => {
  it('ignores X-Forwarded-For unless a proxy is configured', () => {
    proxy.value = undefined;
    expect(createApp().get('trust proxy')).toBe(false);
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
