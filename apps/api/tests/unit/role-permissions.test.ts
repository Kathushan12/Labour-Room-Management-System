import { describe, expect, it } from 'vitest';
import { Permission, ROLE_PERMISSIONS, UserRole } from '@lrms/shared';

const has = (role: UserRole, permission: Permission) => ROLE_PERMISSIONS[role].includes(permission);

const CLINICAL_PREFIXES = [
  'ADMISSIONS_',
  'PATIENTS_',
  'OBSERVATIONS_',
  'PARTOGRAPH_',
  'CARE_PLAN',
  'ESCALATIONS_',
  'EMERGENCY_RESPONSES_',
  'SURGICAL_REVIEWS_',
  'ALERTS_',
  'DISCHARGE_',
  'DELIVERY_',
  'NEWBORN_',
  'APGAR_',
  'POSTPARTUM_',
  'OVERRIDES_',
  'HANDOVERS_',
];

describe('role permissions', () => {
  it('gives the administrator no patient identity or clinical permission', () => {
    const clinical = ROLE_PERMISSIONS[UserRole.ADMIN].filter((p) =>
      CLINICAL_PREFIXES.some((prefix) => p.startsWith(prefix)),
    );
    expect(clinical).toEqual([]);
  });

  it('keeps bed setup, staff accounts and audit logs with the administrator', () => {
    for (const permission of [
      Permission.BEDS_CONFIGURE,
      Permission.USERS_CREATE,
      Permission.USERS_DEACTIVATE,
      Permission.REPORTS_VIEW_DEIDENTIFIED,
      Permission.REPORTS_VIEW_AUDIT_LOGS,
    ]) {
      expect(has(UserRole.ADMIN, permission)).toBe(true);
      expect(has(UserRole.DOCTOR, permission)).toBe(false);
      expect(has(UserRole.NURSE_STAFF, permission)).toBe(false);
    }
  });

  it('lets only doctors use emergency access and acknowledge doctor alerts', () => {
    for (const permission of [Permission.OVERRIDES_EMERGENCY, Permission.ALERTS_ACKNOWLEDGE]) {
      expect(has(UserRole.DOCTOR, permission)).toBe(true);
      expect(has(UserRole.NURSE_STAFF, permission)).toBe(false);
      expect(has(UserRole.ADMIN, permission)).toBe(false);
    }
  });

  it('lets nurses admit, record observations, escalate, discharge and clean beds', () => {
    for (const permission of [
      Permission.ADMISSIONS_CREATE,
      Permission.OBSERVATIONS_RECORD_FHR,
      Permission.ESCALATIONS_CREATE,
      Permission.DISCHARGE_EXECUTE,
      Permission.BEDS_MARK_CLEANED,
    ]) {
      expect(has(UserRole.NURSE_STAFF, permission)).toBe(true);
    }
  });

  it('lets every role change its own password and lists no permission twice', () => {
    for (const role of Object.values(UserRole)) {
      const permissions = ROLE_PERMISSIONS[role];
      expect(permissions).toContain(Permission.USERS_CHANGE_PASSWORD);
      expect(new Set(permissions).size).toBe(permissions.length);
    }
  });
});
