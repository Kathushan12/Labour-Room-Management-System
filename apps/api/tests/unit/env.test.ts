import { describe, expect, it, vi } from 'vitest';
import { validateEnv } from '../../src/config/env.js';

// Throwaway key pair generated for this test only.
const VAPID = {
  VAPID_PUBLIC_KEY:
    'BPs-zGcnuJbzEADjNvXMomG11j8x5lGeMyP0jH07XJ4xvUZF6s3rb1rhtNxT0I95xnjLPWaEkHgQoy5VGyx8pQY',
  VAPID_PRIVATE_KEY: 'm0K20mNGmKb8NTKAIKNsrVFng1UcHy-QALKm0_aR_9k',
  VAPID_SUBJECT: 'mailto:alerts@example.lk',
};

const PRODUCTION = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://lrms:secret@db.internal:5432/lrms',
  LRMS_ENCRYPTION_KEY: 'f1e2d3c4b5a69788f1e2d3c4b5a69788f1e2d3c4b5a69788f1e2d3c4b5a69788',
  LRMS_HMAC_KEY: 'production-like-hmac-key-for-tests-only-0001',
  CSRF_SECRET: 'production-like-csrf-secret-for-tests-only-01',
};

function validate(raw: Record<string, string>) {
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    return validateEnv(raw);
  } finally {
    errorSpy.mockRestore();
  }
}

describe('VAPID environment validation', () => {
  it('refuses to start in production without VAPID keys', () => {
    expect(() => validate(PRODUCTION)).toThrow(/VAPID_PUBLIC_KEY is required in production/);
    expect(() => validate({ ...PRODUCTION, ...VAPID, VAPID_PRIVATE_KEY: '' })).toThrow(
      /VAPID_PRIVATE_KEY is required in production/,
    );
  });

  it('starts in production with a complete VAPID configuration', () => {
    const env = validate({ ...PRODUCTION, ...VAPID });
    expect(env.VAPID_PUBLIC_KEY).toBe(VAPID.VAPID_PUBLIC_KEY);
    expect(env.VAPID_SUBJECT).toBe(VAPID.VAPID_SUBJECT);
  });

  it('leaves push disabled in development when the keys are empty', () => {
    const env = validate({
      NODE_ENV: 'development',
      DATABASE_URL: PRODUCTION.DATABASE_URL,
      VAPID_PUBLIC_KEY: '',
      VAPID_PRIVATE_KEY: '',
      VAPID_SUBJECT: '',
    });
    expect(env.VAPID_PUBLIC_KEY).toBeUndefined();
  });

  it('rejects a partial or malformed VAPID configuration', () => {
    const dev = { NODE_ENV: 'development', DATABASE_URL: PRODUCTION.DATABASE_URL };
    expect(() => validate({ ...dev, VAPID_PUBLIC_KEY: VAPID.VAPID_PUBLIC_KEY })).toThrow(
      /must be set together/,
    );
    expect(() => validate({ ...dev, ...VAPID, VAPID_PRIVATE_KEY: 'too-short' })).toThrow(
      /VAPID_PRIVATE_KEY must be a base64url/,
    );
    expect(() => validate({ ...dev, ...VAPID, VAPID_SUBJECT: 'https://example.lk' })).toThrow(
      /mailto:/,
    );
  });
});
