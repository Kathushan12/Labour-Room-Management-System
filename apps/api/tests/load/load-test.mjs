// Repeatable load test for PER-1, PER-2, PER-3, REQ-2.7 and REQ-7.9. Run it only against a test
// database: it signs in many times, saves observations, escalates and reverses on one admission and
// cycles cleaning on one available bed. Usage (API running on the test database):
//   LOAD_NURSE_USER=... LOAD_NURSE_PASSWORD=... LOAD_DOCTOR_USER=... LOAD_DOCTOR_PASSWORD=... \
//   pnpm --filter @lrms/api test:load
// Optional: LOAD_API (default http://localhost:4100/api/v1), LOAD_CONNECTIONS (30),
// LOAD_SECONDS (15), LOAD_OBSERVATIONS (300), LOAD_CYCLES (20).
import autocannon from 'autocannon';
import { io } from 'socket.io-client';

const API = process.env.LOAD_API ?? 'http://localhost:4100/api/v1';
const ORIGIN = new URL(API).origin;
const CONNECTIONS = Number(process.env.LOAD_CONNECTIONS ?? 30);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 15);
const OBSERVATIONS = Number(process.env.LOAD_OBSERVATIONS ?? 300);
const CYCLES = Number(process.env.LOAD_CYCLES ?? 20);

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}
const nurseLogin = {
  username: required('LOAD_NURSE_USER'),
  password: required('LOAD_NURSE_PASSWORD'),
};
const doctorLogin = {
  username: required('LOAD_DOCTOR_USER'),
  password: required('LOAD_DOCTOR_PASSWORD'),
};

async function signIn(credentials) {
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(credentials),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`Sign-in failed for ${credentials.username}: ${body.error?.code}`);
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  return {
    user: body.data.user,
    token: body.data.accessToken,
    headers: {
      Authorization: `Bearer ${body.data.accessToken}`,
      'X-CSRF-Token': body.data.csrfToken,
      Cookie: cookie,
      'Content-Type': 'application/json',
    },
  };
}

async function call(session, method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: session.headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${json.error?.code}`);
  return json.data;
}

function percentile(values, p) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

const results = [];
function record(name, target, times, errors, total = times.length + errors) {
  const p95 = percentile(times, 95);
  results.push({
    name,
    requests: total,
    errors,
    p50: percentile(times, 50),
    p95,
    max: Math.max(...times),
    target,
    pass: errors === 0 && p95 <= target,
  });
}

// One autocannon run; p95 is computed from every response time, not autocannon's buckets.
async function hammer(name, options) {
  const times = [];
  let errors = 0;
  await autocannon({
    url: `${ORIGIN}${options.path}`,
    connections: CONNECTIONS,
    ...(options.amount ? { amount: options.amount } : { duration: SECONDS }),
    method: options.method ?? 'GET',
    headers: options.headers,
    body: options.body,
    setupClient: (client) =>
      client.on('response', (status, _bytes, responseTime) => {
        if (status >= 200 && status < 300) times.push(responseTime);
        else errors++;
      }),
  });
  record(name, 1000, times, errors);
}

function connectSocket(session) {
  return new Promise((resolve, reject) => {
    const socket = io(ORIGIN, {
      path: '/socket.io',
      transports: ['websocket'],
      auth: { token: `Bearer ${session.token}` },
      extraHeaders: { Origin: ORIGIN },
    });
    socket.once('connection:ready', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

// Arrival time of each socket event, so a reply that comes before we start waiting is not missed.
const arrivals = new Map();
function logArrivals(socket, event, key) {
  socket.on(event, (payload) => {
    const k = `${event}:${key(payload)}`;
    if (!arrivals.has(k)) arrivals.set(k, performance.now());
  });
}
async function arrival(key, timeoutMs = 10000) {
  const deadline = performance.now() + timeoutMs;
  while (!arrivals.has(key)) {
    if (performance.now() > deadline) throw new Error(`No ${key} within ${timeoutMs} ms`);
    await new Promise((r) => setTimeout(r, 2));
  }
  return arrivals.get(key);
}

// For events we start listening to before the request that causes them.
function nextEvent(socket, event, match, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`No ${event} within ${timeoutMs} ms`));
    }, timeoutMs);
    function handler(payload) {
      if (!match(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(performance.now());
    }
    socket.on(event, handler);
  });
}

const LOAD_MARKER = 'Load test, not a clinical event';
// A reversed escalation whose alert was never acknowledged stays open on the ward board as
// "call doctor", so close the alert first.
async function reverse(doctor, admissionId, escalation) {
  const path = `/admissions/${admissionId}/escalations/${escalation.id}`;
  if (!escalation.acknowledgedAt) await call(doctor, 'POST', `${path}/acknowledge`, {});
  await call(doctor, 'POST', `${path}/reverse`, {
    reason: 'Load test cycle, not a clinical event',
  });
}

async function main() {
  console.log(`Load test against ${API}: ${CONNECTIONS} connections`);

  // 1. Sign-in first: every sign-in opens a new session.
  await hammer('Sign in (POST /auth/login)', {
    path: '/api/v1/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(nurseLogin),
  });

  const nurse = await signIn(nurseLogin);
  const doctor = await signIn(doctorLogin);
  const wards = await call(nurse, 'GET', '/wards');
  const ward = (wards.items ?? wards)[0];
  const board = await call(nurse, 'GET', `/wards/${ward.id}/bed-board`);
  const admissions = await call(nurse, 'GET', '/admissions?status=ADMITTED&limit=50');
  let admission = null;
  for (const a of admissions.items ?? admissions) {
    const team = await call(nurse, 'GET', `/admissions/${a.id}/staff`);
    if (team.attendingDoctor?.staffId !== doctor.user.id) continue;
    // Undo an escalation left open by an interrupted earlier run; leave real ones alone.
    for (const e of await call(nurse, 'GET', `/admissions/${a.id}/escalations`)) {
      if (e.clinicalReason === LOAD_MARKER && !e.reversedAt) await reverse(doctor, a.id, e);
    }
    const current = await call(nurse, 'GET', `/admissions/${a.id}`);
    if (current.currentCarePlan !== 'EMERGENCY_CESAREAN') {
      admission = a;
      break;
    }
  }
  if (!admission) throw new Error('No admitted patient of this doctor that is not escalated');
  const freeBed = (board.beds ?? []).find((b) => b.status === 'AVAILABLE');
  console.log(`Ward ${ward.code}, admission ${admission.admissionReferenceId}`);

  // 2. Bed board and observation save under 30 connections (PER-2).
  await hammer('Bed board (GET /wards/{id}/bed-board)', {
    path: `/api/v1/wards/${ward.id}/bed-board`,
    headers: nurse.headers,
  });
  await hammer('Observation save (POST maternal observation)', {
    path: `/api/v1/admissions/${admission.id}/observations/maternal`,
    method: 'POST',
    headers: nurse.headers,
    body: JSON.stringify({ pulseRateBpm: 82, clinicalNotes: 'Load test entry' }),
    amount: OBSERVATIONS,
  });

  // 3. Alert delivery and state changes while the bed board is under load (PER-1, REQ-7.9).
  const doctorSocket = await connectSocket(doctor);
  const nurseSocket = await connectSocket(nurse);
  await new Promise((resolve) =>
    nurseSocket.emit('room:join', { room: `ward:${ward.id}` }, resolve),
  );
  doctorSocket.on('alert:new', (alert) =>
    doctorSocket.emit('alert:receipt', { escalationId: alert.escalationId }),
  );
  logArrivals(doctorSocket, 'alert:new', (a) => a.escalationId);
  logArrivals(nurseSocket, 'alert:state', (s) => `${s.escalationId}:${s.state}`);

  const background = autocannon({
    url: `${ORIGIN}/api/v1/wards/${ward.id}/bed-board`,
    connections: CONNECTIONS,
    duration: 3600,
    headers: nurse.headers,
  });
  const toDoctor = [];
  const delivered = [];
  const acknowledged = [];
  let alertErrors = 0;
  for (let i = 0; i < CYCLES; i++) {
    let escalation = null;
    let acked = false;
    try {
      const sent = performance.now();
      escalation = await call(nurse, 'POST', `/admissions/${admission.id}/escalations`, {
        reason: 'OTHER',
        clinicalReason: LOAD_MARKER,
      });
      toDoctor.push((await arrival(`alert:new:${escalation.id}`)) - sent);
      delivered.push((await arrival(`alert:state:${escalation.id}:DELIVERED`)) - sent);

      const ackSent = performance.now();
      await call(
        doctor,
        'POST',
        `/admissions/${admission.id}/escalations/${escalation.id}/acknowledge`,
        {},
      );
      acked = true;
      acknowledged.push((await arrival(`alert:state:${escalation.id}:ACKNOWLEDGED`)) - ackSent);
    } catch (err) {
      alertErrors++;
      console.error(`Alert cycle ${i + 1}: ${err.message}`);
    } finally {
      if (escalation) {
        await reverse(doctor, admission.id, { ...escalation, acknowledgedAt: acked || null });
      }
    }
  }
  record('Alert reaches doctor (escalation to alert:new)', 2000, toDoctor, alertErrors);
  record('Alert Delivered on ward board (PER-1, REQ-7.9)', 2000, delivered, alertErrors);
  record('Acknowledged on ward board (REQ-7.9)', 2000, acknowledged, alertErrors);

  // 4. Bed status reaching another open ward board (REQ-2.7, PER-3).
  if (freeBed) {
    const bedTimes = [];
    let bedErrors = 0;
    for (let i = 0; i < CYCLES; i++) {
      for (const step of ['start', 'complete']) {
        try {
          const sent = performance.now();
          const seen = nextEvent(nurseSocket, 'bed:updated', (b) => b.bedId === freeBed.id);
          await call(nurse, 'POST', `/beds/${freeBed.id}/cleaning/${step}`, {});
          bedTimes.push((await seen) - sent);
        } catch (err) {
          bedErrors++;
          console.error(`Bed ${step} ${i + 1}: ${err.message}`);
        }
      }
    }
    record('Bed change on ward board (REQ-2.7, PER-3)', 2000, bedTimes, bedErrors);
  } else {
    console.log('No available bed: bed update timing skipped');
  }

  background.stop();
  doctorSocket.close();
  nurseSocket.close();

  const ms = (v) => (Number.isFinite(v) ? `${Math.round(v)} ms` : '-');
  console.log('\n| Scenario | Requests | Errors | p50 | p95 | Max | Target (p95) | Result |');
  console.log('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const r of results) {
    console.log(
      `| ${r.name} | ${r.requests} | ${r.errors} | ${ms(r.p50)} | ${ms(r.p95)} | ${ms(r.max)} | ≤ ${r.target} ms | ${r.pass ? 'PASS' : 'FAIL'} |`,
    );
  }
  process.exit(results.every((r) => r.pass) ? 0 : 1);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
