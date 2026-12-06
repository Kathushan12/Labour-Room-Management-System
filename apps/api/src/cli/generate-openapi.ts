// Writes documentation/api/openapi.json from the running route table. Paths and methods come from
// Express itself; summaries, permissions and request bodies are read from the route files, the
// controllers and the zod schemas they validate with. Run: pnpm --filter @lrms/api docs:openapi
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { createApp } from '../app.js';
import { listExpressRoutes } from './express-routes.js';

const apiRoot = path.resolve(import.meta.dirname, '../..');
const repoRoot = path.resolve(apiRoot, '../..');
const outFile = path.join(repoRoot, 'documentation/api/openapi.json');

// Where each route file is mounted under /api/v1 (see app.ts and ward.routes.ts).
const ROUTE_FILES: Record<string, string> = {
  'src/routes/health.routes.ts': '/health',
  'src/routes/auth.routes.ts': '/auth',
  'src/modules/users/user.routes.ts': '/users',
  'src/modules/patients/patient.routes.ts': '/patients',
  'src/modules/analytics/analytics.routes.ts': '/analytics',
  'src/modules/audit/audit.routes.ts': '/audit-logs',
  'src/modules/realtime/notification.routes.ts': '/notifications',
  'src/modules/push/push.routes.ts': '/push',
  'src/modules/admissions/admission.routes.ts': '/admissions',
  'src/modules/wards/ward.routes.ts': '/wards',
  'src/modules/ward-staff/ward-staff.routes.ts': '/wards/:wardId/staff',
  'src/modules/shifts/shift.routes.ts': '/wards/:wardId/shifts',
  'src/modules/beds/bed.routes.ts': '/beds',
  'src/modules/bed-allocations/bed-allocation.routes.ts': '/bed-allocations',
  'src/modules/patient-assignments/patient-assignment.routes.ts': '/patient-assignments',
  'src/modules/clinical-observations/clinical-observation.routes.ts': '',
  'src/modules/clinical-care/clinical-care.routes.ts': '',
  'src/modules/postpartum-delivery/delivery.routes.ts': '',
};

interface RouteInfo {
  file: string;
  summary: string;
  handler: string | null;
  authenticated: boolean;
  permissions: string[];
  anyPermission: boolean;
  roles: string[];
}

// Splits "a, b(c, d), [e, f]" at top-level commas.
function splitArgs(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = '';
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    } else if ('([{'.includes(ch)) {
      depth++;
    } else if (')]}'.includes(ch)) {
      depth--;
    } else if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function closingParen(source: string, open: number): number {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')' && --depth === 0) return i;
  }
  throw new Error('Unbalanced parentheses');
}

const humanise = (name: string) => {
  const words = name
    .replace(/Handler$/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

function guardInfo(text: string, info: RouteInfo, arrays: Map<string, string>) {
  const expanded = text.startsWith('...') ? (arrays.get(text.slice(3)) ?? '') : text;
  if (/\bauthenticate\w*\b/.test(expanded)) info.authenticated = true;
  for (const m of expanded.matchAll(/requirePermission\(Permission\.(\w+)\)/g)) {
    info.permissions.push(m[1]);
  }
  const any = expanded.match(/requireAnyPermission\(\[([^\]]*)\]\)/);
  if (any) {
    info.anyPermission = true;
    info.permissions.push(...[...any[1].matchAll(/Permission\.(\w+)/g)].map((m) => m[1]));
  }
  const roles = expanded.match(/requireRole\(\[([^\]]*)\]\)/);
  if (roles) info.roles.push(...[...roles[1].matchAll(/UserRole\.(\w+)/g)].map((m) => m[1]));
}

function parseRouteFile(file: string, prefix: string): Map<string, RouteInfo> {
  const source = fs.readFileSync(path.join(apiRoot, file), 'utf8');
  const routes = new Map<string, RouteInfo>();
  const arrays = new Map<string, string>();
  for (const m of source.matchAll(/const (\w+) = \[([^\]]*\])?[^\]]*\];/g)) arrays.set(m[1], m[0]);
  const fileWideAuth = /\.use\(\s*authenticate/.test(source);

  for (const m of source.matchAll(/^(\w+)\.(get|post|patch|put|delete)\(/gm)) {
    const open = m.index! + m[0].length - 1;
    const args = splitArgs(source.slice(open + 1, closingParen(source, open)));
    const paths = [...args[0].matchAll(/'([^']*)'/g)].map((p) => p[1]);
    const before = source.slice(0, m.index).trimEnd().split('\n');
    const comment = before.at(-1)?.trim().startsWith('//')
      ? before
          .at(-1)!
          .trim()
          .replace(/^\/\/\s*/, '')
      : null;
    const last = args.at(-1)!;
    const handler =
      last.match(/^\w+\.(\w+)(?:\.bind\(.*\))?$/s)?.[1] ?? (/^\w+$/.test(last) ? last : null);
    const info: RouteInfo = {
      file,
      summary: comment && comment.length < 90 ? comment : handler ? humanise(handler) : '',
      handler,
      authenticated: fileWideAuth,
      permissions: [],
      anyPermission: false,
      roles: [],
    };
    for (const guard of args.slice(1, -1)) guardInfo(guard, info, arrays);
    for (const p of paths) {
      const full = `/api/v1${prefix}${p}`.replace(/:(\w+)/g, '{$1}').replace(/(.)\/$/, '$1');
      routes.set(`${m[2].toUpperCase()} ${full}`, info);
    }
  }
  return routes;
}

// The source of a method or exported function, up to the next one.
function methodScope(source: string, name: string): string | null {
  const def = new RegExp(
    `(?:function\\s+${name}\\s*\\(|\\b${name}\\s*=\\s*async|^\\s*(?:public\\s+)?(?:async\\s+)?${name}\\s*\\()`,
    'm',
  ).exec(source);
  if (!def) return null;
  const rest = source.slice(def.index);
  const next = rest.slice(1).search(/\n(?:export | {2}(?:public |private )?async \w+\()/);
  return next > 0 ? rest.slice(0, next + 1) : rest;
}

async function loadSchema(file: string, source: string, name: string): Promise<z.ZodType | null> {
  const imported = new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*'([^']+)'`).exec(
    source,
  );
  const from = imported?.[1];
  const specifier = !from
    ? pathToFileURL(file).href
    : from.startsWith('.')
      ? pathToFileURL(path.resolve(path.dirname(file), from.replace(/\.js$/, '.ts'))).href
      : from;
  const mod = (await import(specifier)) as Record<string, unknown>;
  return (mod[name] as z.ZodType | undefined) ?? null;
}

// The zod schema the handler (or the service method it hands req.body to) validates with.
// readsBody is false when the handler never looks at the body.
async function bodySchema(
  info: RouteInfo,
): Promise<{ schema: z.ZodType | null; readsBody: boolean }> {
  const none = { schema: null, readsBody: true };
  if (!info.handler) return none;
  const dir = path.join(apiRoot, path.dirname(info.file));
  const inDir = (suffix: string) =>
    fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(suffix))
      .map((f) => path.join(dir, f));
  for (const controller of [
    ...inDir('.controller.ts'),
    path.join(apiRoot, 'src/controllers/auth.controller.ts'),
  ]) {
    const source = fs.readFileSync(controller, 'utf8');
    const scope = methodScope(source, info.handler);
    if (!scope) continue;
    if (!scope.includes('req.body')) return { schema: null, readsBody: false };
    const used = scope.match(/(\w+Schema)\.(?:safeParse|parse)\(req\.body/);
    if (used) return { schema: await loadSchema(controller, source, used[1]), readsBody: true };
    const delegated = scope.match(/\w+Service\.(\w+)\([^)]*req\.body/s);
    if (!delegated) return none;
    for (const service of inDir('.service.ts')) {
      const serviceSource = fs.readFileSync(service, 'utf8');
      const serviceScope = methodScope(serviceSource, delegated[1]);
      const parsed = serviceScope?.match(/(\w+Schema)\.(?:safeParse|parse)\(/);
      if (parsed) {
        return { schema: await loadSchema(service, serviceSource, parsed[1]), readsBody: true };
      }
    }
    return none;
  }
  return none;
}

const VERBS: Record<string, string> = {
  GET: 'Get',
  POST: 'Submit',
  PATCH: 'Update',
  PUT: 'Replace',
  DELETE: 'Delete',
};

const TAGS: Record<string, string> = {
  routes: 'Auth and health',
  users: 'Staff accounts',
  patients: 'Patients',
  analytics: 'Reports',
  audit: 'Audit log',
  realtime: 'Notifications',
  push: 'Push',
  admissions: 'Admissions',
  wards: 'Wards and ward settings',
  'ward-staff': 'Ward staff',
  shifts: 'Shifts',
  beds: 'Beds and bed status',
  'bed-allocations': 'Bed allocations',
  'patient-assignments': 'Care team',
  'clinical-observations': 'Observations',
  'clinical-care': 'Care plans, escalations and alerts',
  'postpartum-delivery': 'Delivery, newborn and discharge',
};

async function main() {
  const meta = new Map<string, RouteInfo>();
  for (const [file, prefix] of Object.entries(ROUTE_FILES)) {
    for (const [key, info] of parseRouteFile(file, prefix)) meta.set(key, info);
  }

  const paths: Record<string, Record<string, unknown>> = {};
  const missing: string[] = [];
  for (const route of listExpressRoutes(createApp())) {
    const [method, routePath] = route.split(' ');
    const info = meta.get(route);
    if (!info) {
      missing.push(route);
      continue;
    }
    const params = [...routePath.matchAll(/\{(\w+)\}/g)].map((p) => ({
      name: p[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    const lines: string[] = [];
    if (info.roles.length) lines.push(`Roles: ${info.roles.join(', ')}.`);
    if (info.permissions.length) {
      lines.push(
        `${info.anyPermission ? 'Any of the permissions' : 'Permission'}: ${info.permissions.join(', ')}.`,
      );
    }
    const operation: Record<string, unknown> = {
      tags: [TAGS[path.basename(path.dirname(info.file))]],
      summary: info.summary || `${VERBS[method]} ${routePath.replace('/api/v1', '')}`,
      ...(lines.length && { description: lines.join(' ') }),
      ...(info.handler && { operationId: `${method.toLowerCase()}_${info.handler}` }),
      ...(params.length && { parameters: params }),
      security: info.authenticated ? [{ bearerAuth: [] }] : [],
      ...(info.permissions.length && { 'x-permissions': info.permissions }),
      ...(info.roles.length && { 'x-roles': info.roles }),
      responses: {
        '200': { $ref: '#/components/responses/Success' },
        ...(info.authenticated && {
          '401': { $ref: '#/components/responses/Error' },
          '403': { $ref: '#/components/responses/Error' },
        }),
      },
    };
    const { schema, readsBody } =
      method === 'GET' || method === 'DELETE'
        ? { schema: null, readsBody: false }
        : await bodySchema(info);
    if (readsBody) {
      operation.requestBody = {
        required: Boolean(schema),
        content: {
          'application/json': {
            schema: schema
              ? z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })
              : { type: 'object', description: 'Validated in the service layer.' },
          },
        },
      };
      (operation.responses as Record<string, unknown>)['400'] = {
        $ref: '#/components/responses/Error',
      };
    }
    // OpenAPI paths share one entry per path; operation ids keep duplicate handlers apart.
    paths[routePath] ??= {};
    paths[routePath][method.toLowerCase()] = operation;
  }
  if (missing.length) {
    throw new Error(
      `No route metadata for:\n  ${missing.join('\n  ')}\nAdd the file to ROUTE_FILES.`,
    );
  }

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'LRMS API',
      version: '1.0.0',
      description:
        'Labour Room Management System REST API. Every response uses the envelope ' +
        '{ success, data | error, timestamp }. Sign in with POST /auth/login, then send ' +
        'Authorization: Bearer <accessToken>. POST, PATCH and DELETE also need the X-CSRF-Token ' +
        'header matching the lrms_csrf cookie. Times are UTC ISO 8601. Real-time events ' +
        '(alert:new, alert:state, bed:updated, observation:new) use Socket.IO at /socket.io and ' +
        'are described in API_REFERENCE.md. Rebuild with `pnpm --filter @lrms/api docs:openapi`.',
    },
    servers: [{ url: 'http://localhost:4000', description: 'Local development' }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      responses: {
        Success: {
          description: 'OK',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['success', 'timestamp'],
                properties: {
                  success: { const: true },
                  data: {},
                  timestamp: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
        Error: {
          description: 'Error',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['success', 'error', 'timestamp'],
                properties: {
                  success: { const: false },
                  error: {
                    type: 'object',
                    required: ['code', 'message'],
                    properties: { code: { type: 'string' }, message: { type: 'string' } },
                  },
                  timestamp: { type: 'string', format: 'date-time' },
                },
              },
            },
          },
        },
      },
    },
    paths,
  };
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(spec, null, 2) + '\n');
  const count = Object.values(paths).reduce((n, ops) => n + Object.keys(ops).length, 0);
  console.log(`Wrote ${path.relative(repoRoot, outFile)}: ${count} operations`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
