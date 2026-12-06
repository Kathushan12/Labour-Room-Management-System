import { describe, expect, it } from 'vitest';
import { StaffAssignmentRole, UserRole } from '@lrms/shared';
import { assignmentRoleLabel, humanizeEnum, roleLabel, shortName } from '../../src/lib/labels.js';

describe('labels', () => {
  it('turns enum values into readable text', () => {
    expect(humanizeEnum('NORMAL_DELIVERY')).toBe('Normal delivery');
    expect(humanizeEnum(null)).toBe('');
    expect(humanizeEnum('')).toBe('');
  });

  it('names each role', () => {
    expect(roleLabel(UserRole.NURSE_STAFF)).toBe('Nurse');
    expect(roleLabel(UserRole.DOCTOR)).toBe('Doctor');
    expect(roleLabel(UserRole.ADMIN)).toBe('Administrator');
    expect(roleLabel('WARD_CLERK')).toBe('Ward clerk');
    expect(assignmentRoleLabel(StaffAssignmentRole.PRIMARY_NURSE)).toBe('Primary nurse');
  });

  it('shortens names for the phone top bar and keeps the title', () => {
    expect(shortName('Sister Dilani Fernando')).toBe('Sr. D. Fernando');
    expect(shortName('Dr. Nimal Kumara Perera')).toBe('Dr. N. Perera');
    expect(shortName('Kamala Silva')).toBe('K. Silva');
    expect(shortName('  Admin  ')).toBe('Admin');
    expect(shortName(undefined)).toBe('');
  });
});
