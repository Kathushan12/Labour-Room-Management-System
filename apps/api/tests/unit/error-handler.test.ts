import { describe, expect, it, vi } from 'vitest';
import type { NextFunction, Request, Response } from 'express';

vi.mock('../../src/common/logging/logger.js', () => ({ logger: { error: vi.fn() } }));

const { errorHandler } = await import('../../src/common/middleware/error-handler.js');

function run(err: Error & { statusCode?: number; code?: string }) {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  const req = { id: 'r1', method: 'POST', originalUrl: '/api/v1/admissions' } as unknown as Request;
  errorHandler(err, req, res as unknown as Response, vi.fn() as unknown as NextFunction);
  return { status: res.status.mock.calls[0][0], body: res.json.mock.calls[0][0] };
}

describe('error responses (SEC-8)', () => {
  it('hides the message and stack of an unexpected error', () => {
    const err = new Error('duplicate key value violates unique constraint "patients_nic_hash_key"');
    const { status, body } = run(err);
    const text = JSON.stringify(body);
    expect(status).toBe(500);
    expect(body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(text).not.toContain('patients_nic_hash_key');
    expect(text).not.toContain('at ');
    expect(text).not.toContain('error-handler');
  });

  it('passes on the message of an expected error', () => {
    const err = Object.assign(new Error('Only an active admission can be escalated'), {
      statusCode: 409,
      code: 'ADMISSION_NOT_ACTIVE',
    });
    const { status, body } = run(err);
    expect(status).toBe(409);
    expect(body.error).toEqual({
      code: 'ADMISSION_NOT_ACTIVE',
      message: 'Only an active admission can be escalated',
    });
    expect(JSON.stringify(body)).not.toContain('stack');
  });
});
