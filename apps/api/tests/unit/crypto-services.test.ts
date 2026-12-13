import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { UserRole } from '@lrms/shared';

const keys = await vi.hoisted(async () => {
  const { generateKeyPairSync } = await import('crypto');
  const pair = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { privateKey: pair.privateKey, publicKey: pair.publicKey };
});

vi.mock('../../src/config/env.js', () => ({
  env: {
    CSRF_SECRET: 'test_csrf_secret_with_at_least_thirty_two_characters',
    JWT_ACCESS_EXPIRATION_SECONDS: 900,
    JWT_ISSUER: 'lrms-api',
    JWT_AUDIENCE: 'lrms-web',
    LRMS_ENCRYPTION_KEY: 'ab'.repeat(32),
    LRMS_HMAC_KEY: 'test_hmac_key_with_at_least_thirty_two_characters',
  },
}));
vi.mock('../../src/common/crypto/key-manager.js', () => ({
  getPrivateKey: () => keys.privateKey,
  getPublicKey: () => keys.publicKey,
}));

const { generateCsrfToken, verifyCsrfToken } =
  await import('../../src/common/crypto/csrf.service.js');
const { signAccessToken, verifyAccessToken, JwtServiceError } =
  await import('../../src/common/crypto/jwt.service.js');
const { EncryptionService, DecryptionError } =
  await import('../../src/common/crypto/encryption.service.js');
const { BlindIndexService } = await import('../../src/common/crypto/blind-index.service.js');
const { validatePasswordInput, verifyPassword, needsRehash, generateTemporaryPassword } =
  await import('../../src/common/crypto/password.service.js');

describe('CSRF tokens', () => {
  it('accepts a token it issued', () => {
    expect(verifyCsrfToken(generateCsrfToken())).toBe(true);
  });

  it('rejects empty, malformed and tampered tokens', () => {
    const [token, signature] = generateCsrfToken().split('.');
    expect(verifyCsrfToken('')).toBe(false);
    expect(verifyCsrfToken(undefined as unknown as string)).toBe(false);
    expect(verifyCsrfToken('no-dot-here')).toBe(false);
    expect(verifyCsrfToken('a.b.c')).toBe(false);
    expect(verifyCsrfToken(`${token}.short`)).toBe(false);
    const flipped = signature[0] === 'a' ? `b${signature.slice(1)}` : `a${signature.slice(1)}`;
    expect(verifyCsrfToken(`${token}.${flipped}`)).toBe(false);
    expect(verifyCsrfToken(`other${token}.${signature}`)).toBe(false);
  });
});

describe('access tokens', () => {
  const payload = {
    sub: 'user-1',
    username: 'nurse.silva',
    role: UserRole.NURSE_STAFF,
    sessionId: 'session-1',
  };

  it('signs and verifies a token with the configured issuer and audience', () => {
    const decoded = verifyAccessToken(signAccessToken(payload));
    expect(decoded).toMatchObject({ ...payload, iss: 'lrms-api', aud: 'lrms-web' });
    expect(decoded.exp! - decoded.iat!).toBe(900);
  });

  it('reports an expired token', () => {
    const expired = jwt.sign(
      { ...payload, exp: Math.floor(Date.now() / 1000) - 60 },
      keys.privateKey,
      {
        algorithm: 'RS256',
        issuer: 'lrms-api',
        audience: 'lrms-web',
      },
    );
    expect(() => verifyAccessToken(expired)).toThrow(
      expect.objectContaining({ code: 'TOKEN_EXPIRED' }),
    );
  });

  it('refuses tokens signed another way or for another audience', () => {
    const hs256 = jwt.sign(payload, 'shared-secret', { algorithm: 'HS256' });
    const otherAudience = jwt.sign(payload, keys.privateKey, {
      algorithm: 'RS256',
      issuer: 'lrms-api',
      audience: 'someone-else',
    });
    for (const token of [hs256, otherAudience, 'not-a-token']) {
      expect(() => verifyAccessToken(token)).toThrow(JwtServiceError);
      expect(() => verifyAccessToken(token)).toThrow(
        expect.objectContaining({ code: 'INVALID_TOKEN' }),
      );
    }
  });

  it('wraps unexpected verification errors', () => {
    const spy = vi.spyOn(jwt, 'verify').mockImplementation(() => {
      throw new Error('boom');
    });
    expect(() => verifyAccessToken('x')).toThrow(
      expect.objectContaining({ code: 'TOKEN_VERIFICATION_FAILED' }),
    );
    spy.mockRestore();
  });
});

describe('AES-256-GCM encryption of personal details', () => {
  const service = new EncryptionService();

  it('round-trips text and uses a fresh nonce each time', () => {
    const a = service.encrypt('Kamala Perera');
    const b = service.encrypt('Kamala Perera');
    expect(service.decrypt(a)).toBe('Kamala Perera');
    expect(a.nonce.equals(b.nonce)).toBe(false);
    expect(a.keyVersion).toBe('v1');
    expect(service.getCurrentKeyVersion()).toBe('v1');
  });

  it('rejects a bad key and non-string input', () => {
    expect(() => new EncryptionService('abcd')).toThrow(/64 hexadecimal/);
    expect(() => service.encrypt(42 as unknown as string)).toThrow(/must be a string/);
  });

  it('detects missing parts, wrong sizes and tampering', () => {
    const data = service.encrypt('0771234567');
    expect(() => service.decrypt({ ...data, authTag: undefined as unknown as Buffer })).toThrow(
      DecryptionError,
    );
    expect(() => service.decrypt({ ...data, nonce: Buffer.alloc(8) })).toThrow(/nonce length/);
    expect(() => service.decrypt({ ...data, authTag: Buffer.alloc(8) })).toThrow(/auth tag/);
    const tampered = Buffer.from(data.ciphertext);
    tampered[0] ^= 0xff;
    expect(() => service.decrypt({ ...data, ciphertext: tampered })).toThrow(/tampered/);
    const otherKey = new EncryptionService('cd'.repeat(32), 'v2');
    expect(() => otherKey.decrypt(data)).toThrow(DecryptionError);
  });
});

describe('blind index for NIC and phone search', () => {
  const service = new BlindIndexService();

  it('normalises before hashing so equal values match', () => {
    expect(service.computeBlindIndexHex(' 851234567v ', 'nic')).toBe(
      service.computeBlindIndexHex('851234567V', 'nic'),
    );
    expect(service.computeBlindIndexHex('077-123 4567', 'phone')).toBe(
      service.computeBlindIndexHex('0771234567', 'phone'),
    );
    expect(service.normalize('  endpoint  ', 'push_endpoint')).toBe('endpoint');
    expect(service.computeBlindIndex('0771234567', 'phone')).toHaveLength(32);
  });

  it('returns null for empty values and refuses a short key', () => {
    expect(service.computeBlindIndex(null, 'nic')).toBeNull();
    expect(service.computeBlindIndex('   ', 'phone')).toBeNull();
    expect(service.computeBlindIndexHex(undefined, 'phone')).toBeNull();
    expect(() => new BlindIndexService('too-short')).toThrow(/at least 32/);
  });
});

describe('password policy and helpers', () => {
  it('explains each rule that a password breaks', () => {
    expect(validatePasswordInput('')).toEqual({ valid: false, message: 'Password is required' });
    expect(validatePasswordInput('Short1!').message).toMatch(/at least/);
    expect(validatePasswordInput(`Aa1!${'x'.repeat(130)}`).message).toMatch(/exceed 128/);
    expect(validatePasswordInput('alllowercase123!!').message).toMatch(/uppercase/);
    expect(validatePasswordInput('ALLUPPERCASE123!!').message).toMatch(/lowercase/);
    expect(validatePasswordInput('NoDigitsInHere!!!').message).toMatch(/numeric/);
    expect(validatePasswordInput('NoSymbolsInHere123').message).toMatch(/special/);
    expect(validatePasswordInput('Labour@Room2026x')).toEqual({ valid: true });
  });

  it('treats bad input and malformed hashes as a failed match', async () => {
    expect(await verifyPassword('', 'hash')).toBe(false);
    expect(await verifyPassword('Labour@Room2026x', '')).toBe(false);
    expect(await verifyPassword('Labour@Room2026x', 'not-an-argon2-hash')).toBe(false);
    expect(needsRehash('not-an-argon2-hash')).toBe(true);
  });

  it('generates temporary passwords that meet the policy', () => {
    for (let i = 0; i < 20; i++) {
      const password = generateTemporaryPassword(4);
      expect(password.length).toBeGreaterThanOrEqual(15);
      expect(validatePasswordInput(password)).toEqual({ valid: true });
    }
    expect(generateTemporaryPassword(24)).toHaveLength(24);
  });
});
