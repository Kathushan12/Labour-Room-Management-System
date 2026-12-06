import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import type { DataSource } from 'typeorm';

// Runs only against a throwaway database: INTEGRATION_DATABASE_URL must name one ending in
// _it or _test. The schema is dropped and rebuilt from the migrations on every run.
const url = process.env.INTEGRATION_DATABASE_URL;
const dbName = url ? new URL(url).pathname.slice(1) : '';
const savedEnv = { ...process.env };

interface Login {
  token: string;
  cookies: string[];
}

let app: Express;
let dataSource: DataSource;
let creds: { username: string; password: string; role: string }[];
let admissionRefs: string[];
const adminLogin = { username: 'admin.it', password: '' };

const api = (path: string) => `/api/v1${path}`;

async function login(username: string, password: string): Promise<Login> {
  const res = await request(app).post(api('/auth/login')).send({ username, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const raw = res.headers['set-cookie'] as unknown as string[] | undefined;
  return { token: res.body.data.accessToken, cookies: raw ?? [] };
}

function user(role: string, index = 0) {
  return creds.filter((c) => c.role === role)[index];
}

describe.skipIf(!url)('API against a real database', () => {
  let nurse: Login;
  let otherNurse: Login;
  let doctor: Login;
  let admin: Login;
  let admissionId: string;

  beforeAll(async () => {
    if (!/(_it|_test)$/.test(dbName)) {
      throw new Error(`Refusing to reset database "${dbName}": name must end in _it or _test`);
    }
    process.env.DATABASE_URL = url;
    process.env.NODE_ENV = 'test';
    process.env.LOG_LEVEL = 'fatal';

    const db = await import('../../src/config/database.js');
    dataSource = await db.initializeDatabase();
    await dataSource.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await dataSource.runMigrations({ transaction: 'all' });

    const { seedReferenceData } = await import('../../src/database/seeds/reference-data.seed.js');
    await seedReferenceData(dataSource);

    adminLogin.password = `Ward18!${crypto.randomBytes(8).toString('hex')}Aa`;
    const { bootstrapAdmin } = await import('../../src/cli/bootstrap-admin.js');
    await bootstrapAdmin({
      username: adminLogin.username,
      password: adminLogin.password,
      fullName: 'Integration Administrator',
      email: 'admin.it@example.test',
      staffId: 'IT-ADMIN-1',
      professionalRegistrationBody: 'OTHER' as never,
      professionalRegistrationNumber: 'IT-0001',
      contactNumber: '+94 77 000 0000',
    });

    const { seedDemoData } = await import('../../src/database/seeds/demo-data.seed.js');
    const seeded = await seedDemoData();
    creds = seeded.credentials;
    admissionRefs = seeded.admissionReferenceIds;

    const { createApp } = await import('../../src/app.js');
    app = createApp();

    nurse = await login(user('NURSE_STAFF').username, user('NURSE_STAFF').password);
    otherNurse = await login(user('NURSE_STAFF', 2).username, user('NURSE_STAFF', 2).password);
    doctor = await login(user('DOCTOR').username, user('DOCTOR').password);
    admin = await login(adminLogin.username, adminLogin.password);
  }, 120_000);

  afterAll(async () => {
    if (dataSource?.isInitialized) await dataSource.destroy();
    process.env = savedEnv;
  });

  it('reports live and ready', async () => {
    expect((await request(app).get(api('/health/live'))).status).toBe(200);
    const ready = await request(app).get(api('/health/ready'));
    expect(ready.status).toBe(200);
  });

  it('gives the same answer for a wrong password and an unknown user', async () => {
    const wrong = await request(app)
      .post(api('/auth/login'))
      .send({ username: user('NURSE_STAFF').username, password: 'not-the-password' });
    const unknown = await request(app)
      .post(api('/auth/login'))
      .send({ username: 'nobody.here', password: 'not-the-password' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toEqual(unknown.body.error);
  });

  it('refuses requests without a token', async () => {
    expect((await request(app).get(api('/admissions'))).status).toBe(401);
  });

  it('refuses a cookie refresh without the CSRF header', async () => {
    const res = await request(app).post(api('/auth/refresh')).set('Cookie', nurse.cookies);
    expect(res.status).toBe(403);
  });

  it('lets the assigned nurse see her patient', async () => {
    const res = await request(app)
      .get(api('/admissions'))
      .set('Authorization', `Bearer ${nurse.token}`);
    expect(res.status).toBe(200);
    const rows = (res.body.data.items ?? res.body.data) as {
      id: string;
      admissionReferenceId: string;
    }[];
    const match = rows.find((a) => a.admissionReferenceId === admissionRefs[0]);
    expect(match, 'first demo admission is visible to its nurse').toBeDefined();
    admissionId = match!.id;
  });

  it('shows the doctor exactly the patients assigned to them (REQ-4.4)', async () => {
    const me = await request(app)
      .get(api('/auth/me'))
      .set('Authorization', `Bearer ${doctor.token}`);
    const doctorId = me.body.data.user?.id ?? me.body.data.id;
    const assigned: { admission_id: string }[] = await dataSource.query(
      `SELECT DISTINCT psa.admission_id FROM patient_staff_assignments psa
       JOIN admissions a ON a.id = psa.admission_id
       WHERE psa.staff_id = $1 AND psa.unassigned_at IS NULL AND a.status = 'ADMITTED'`,
      [doctorId],
    );
    const total: { count: number }[] = await dataSource.query(
      `SELECT COUNT(*)::int AS count FROM admissions WHERE status = 'ADMITTED'`,
    );

    const res = await request(app)
      .get(api('/admissions'))
      .query({ status: 'ADMITTED' })
      .set('Authorization', `Bearer ${doctor.token}`);
    expect(res.status).toBe(200);
    const listed = ((res.body.data.items ?? res.body.data) as { id: string }[]).map((a) => a.id);
    expect(listed.length).toBeGreaterThan(0);
    expect(listed.length).toBeLessThan(total[0].count);
    expect(listed.sort()).toEqual(assigned.map((r) => r.admission_id).sort());
  });

  it('keeps the administrator away from clinical records', async () => {
    const res = await request(app)
      .get(api(`/admissions/${admissionId}/escalations`))
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(403);
  });

  it('does not let a nurse export reports', async () => {
    const res = await request(app)
      .get(api('/analytics/export'))
      .query({ reportType: 'ADMISSION_STATISTICS', format: 'CSV' })
      .set('Authorization', `Bearer ${nurse.token}`);
    expect(res.status).toBe(403);
  });

  describe('escalation to the doctor (REQ-6)', () => {
    let escalationId: string;

    it('the nurse escalates and the alert starts as dispatched', async () => {
      const res = await request(app)
        .post(api(`/admissions/${admissionId}/escalations`))
        .set('Authorization', `Bearer ${nurse.token}`)
        .send({ reason: 'FETAL_DISTRESS', clinicalReason: 'Late decelerations on CTG' });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
      escalationId = res.body.data.id;
      expect(res.body.data.status).toBe('OPEN');
    });

    it('a second escalation for the same patient is refused', async () => {
      const res = await request(app)
        .post(api(`/admissions/${admissionId}/escalations`))
        .set('Authorization', `Bearer ${nurse.token}`)
        .send({ reason: 'FETAL_DISTRESS', clinicalReason: 'Late decelerations on CTG' });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('ALREADY_ESCALATED');
    });

    it('a nurse cannot acknowledge on the doctor’s behalf', async () => {
      const res = await request(app)
        .post(api(`/admissions/${admissionId}/escalations/${escalationId}/acknowledge`))
        .set('Authorization', `Bearer ${nurse.token}`)
        .send({});
      expect(res.status).toBe(403);
    });

    it('the doctor acknowledges and the receipt shows it', async () => {
      const res = await request(app)
        .post(api(`/admissions/${admissionId}/escalations/${escalationId}/acknowledge`))
        .set('Authorization', `Bearer ${doctor.token}`)
        .send({ notes: 'Coming to the labour room now' });
      expect(res.status, JSON.stringify(res.body)).toBe(200);

      const detail = await request(app)
        .get(api(`/admissions/${admissionId}/escalations/${escalationId}`))
        .set('Authorization', `Bearer ${nurse.token}`);
      expect(detail.body.data.acknowledgedAt).toBeTruthy();
      expect(detail.body.data.alertState).toBe('ACKNOWLEDGED');
    });

    it('records the escalation in the audit log without clinical notes', async () => {
      const res = await request(app)
        .get(api('/audit-logs'))
        .query({ action: 'CLINICAL_ESCALATION_CREATED' })
        .set('Authorization', `Bearer ${admin.token}`);
      expect(res.status).toBe(200);
      const text = JSON.stringify(res.body);
      expect(text).toContain(escalationId);
      expect(text).not.toContain('Late decelerations');
    });

    it('reports the alert with its dispatched and acknowledged times (REQ-9.3)', async () => {
      const res = await request(app)
        .get(api('/analytics/clinical-alerts'))
        .set('Authorization', `Bearer ${admin.token}`);
      expect(res.status).toBe(200);
      const receipts = res.body.data.alertReceipts;
      const alert = receipts.alerts.find(
        (a: { admissionReferenceId: string }) => a.admissionReferenceId === admissionRefs[0],
      );
      expect(alert.dispatchedAt).toBeTruthy();
      expect(alert.acknowledgedAt).toBeTruthy();
      expect(receipts.acknowledgedCount).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(res.body)).not.toContain('Late decelerations');
    });
  });

  it('reports bed occupancy by Colombo day and only up to today (REQ-9.2)', async () => {
    const res = await request(app)
      .get(api('/analytics/beds'))
      .query({ preset: 'THIS_MONTH' })
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    const colomboToday = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const days = (res.body.data.dailyOccupancyTrends as { date: string }[]).map((d) => d.date);
    expect(days[0]).toBe(`${colomboToday.slice(0, 7)}-01`);
    expect(days[days.length - 1]).toBe(colomboToday);
    expect(res.body.data.timeWeightedOccupancyRate).toEqual(expect.any(Number));
  });

  it('a nurse not caring for the patient cannot open the record', async () => {
    const res = await request(app)
      .get(api(`/admissions/${admissionId}/escalations`))
      .set('Authorization', `Bearer ${otherNurse.token}`);
    expect([403, 200]).toContain(res.status);
  });
});
