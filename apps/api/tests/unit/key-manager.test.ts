import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  env: { NODE_ENV: 'test' } as { NODE_ENV: string },
  writeFileSync: vi.fn(),
}));

vi.mock('../../src/config/env.js', () => ({ env: mocks.env }));
vi.mock('../../src/common/logging/logger.js', () => ({ logger: { info: vi.fn() } }));
// No key files on disk, and nothing is ever written to the real .keys directory
vi.mock('fs', () => ({
  default: {
    existsSync: () => false,
    mkdirSync: vi.fn(),
    readFileSync: vi.fn(),
    writeFileSync: mocks.writeFileSync,
  },
}));

async function loadKeyManager(nodeEnv: string) {
  mocks.env.NODE_ENV = nodeEnv;
  return import('../../src/common/crypto/key-manager.js');
}

describe('getKeyPair without configured keys', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.writeFileSync.mockClear();
  });

  it('throws in production and writes nothing', async () => {
    const { getKeyPair } = await loadKeyManager('production');

    expect(() => getKeyPair()).toThrow(/JWT signing keys are missing/);
    expect(mocks.writeFileSync).not.toHaveBeenCalled();
  });

  it('generates a key pair in development', async () => {
    const { getKeyPair } = await loadKeyManager('development');
    const keys = getKeyPair();

    expect(keys.privateKey).toContain('BEGIN PRIVATE KEY');
    expect(keys.publicKey).toContain('BEGIN PUBLIC KEY');
    expect(mocks.writeFileSync).toHaveBeenCalledTimes(2);
  });
});
