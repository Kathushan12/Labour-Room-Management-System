import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { OBSERVATION_INTERVAL_FIELDS } from '@lrms/shared';
import { createApp } from '../../src/app.js';
import { listExpressRoutes } from '../../src/cli/express-routes.js';
import { updateWardSchema } from '../../src/modules/wards/ward.schemas.js';

interface Operation {
  summary?: string;
  tags?: string[];
  responses?: Record<string, unknown>;
  requestBody?: { content: Record<string, { schema: JsonSchema }> };
}
interface JsonSchema {
  properties?: Record<string, JsonSchema>;
  additionalProperties?: JsonSchema;
}

const specFile = path.resolve(import.meta.dirname, '../../../../documentation/api/openapi.json');
const spec = JSON.parse(fs.readFileSync(specFile, 'utf8')) as {
  paths: Record<string, Record<string, Operation>>;
};
const documented = Object.entries(spec.paths)
  .flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p}`))
  .sort();
const served = listExpressRoutes(createApp());
const fix = 'Run `pnpm --filter @lrms/api docs:openapi` and commit documentation/api/openapi.json.';

const bodyOf = (method: string, route: string) =>
  spec.paths[route]?.[method]?.requestBody?.content['application/json'].schema;

describe('OpenAPI spec (DEP-5)', () => {
  it('documents every route the API serves', () => {
    const missing = served.filter((r) => !documented.includes(r));
    expect(missing, `Routes missing from the spec. ${fix}`).toEqual([]);
  });

  it('documents no route the API no longer serves', () => {
    const stale = documented.filter((r) => !served.includes(r));
    expect(stale, `Spec lists routes that do not exist. ${fix}`).toEqual([]);
  });

  it('gives every operation a summary, a tag and responses', () => {
    for (const [route, ops] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(ops)) {
        expect(op.summary, `${method} ${route}`).toBeTruthy();
        expect(op.tags?.length, `${method} ${route}`).toBeGreaterThan(0);
        expect(op.responses, `${method} ${route}`).toHaveProperty('200');
      }
    }
  });

  it('describes the current ward settings, including every observation interval', () => {
    const body = bodyOf('patch', '/api/v1/wards/{id}');
    expect(Object.keys(body?.properties ?? {}).sort(), fix).toEqual(
      Object.keys(updateWardSchema.shape).sort(),
    );
    const interval = body?.properties?.observationIntervals?.additionalProperties;
    expect(Object.keys(interval?.properties ?? {}).sort(), fix).toEqual(
      [...OBSERVATION_INTERVAL_FIELDS].sort(),
    );
  });

  it('describes the bed status changes', () => {
    expect(Object.keys(bodyOf('patch', '/api/v1/beds/{id}/maintenance')?.properties ?? {})).toEqual(
      ['outOfService', 'reason'],
    );
    for (const route of [
      'POST /api/v1/beds/{id}/cleaning/start',
      'POST /api/v1/beds/{id}/cleaning/complete',
      'GET /api/v1/wards/{id}/bed-board',
    ]) {
      expect(documented).toContain(route);
    }
  });
});
