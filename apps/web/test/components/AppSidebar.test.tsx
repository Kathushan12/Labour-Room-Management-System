import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ROLE_PERMISSIONS, UserRole } from '@lrms/shared';

const auth = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock('../../src/hooks/useAuth.js', () => ({ useAuth: () => auth.value }));

import { AppSidebar } from '../../src/components/layout/AppSidebar.js';

function renderAs(role: UserRole) {
  auth.value = { isAuthenticated: true, permissions: ROLE_PERMISSIONS[role] };
  render(
    <MemoryRouter>
      <AppSidebar currentRole={role} isMobileOpen={false} onMobileClose={() => {}} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.value = {};
});

describe('AppSidebar', () => {
  it('hides the observation pages from the administrator, whose route guard refuses them', () => {
    renderAs(UserRole.ADMIN);
    expect(screen.queryByRole('link', { name: /Maternal Vitals/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Fetal Vitals/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Security Audit Logs/ })).toBeInTheDocument();
  });

  it('shows the observation pages to nurses and doctors', () => {
    renderAs(UserRole.NURSE_STAFF);
    expect(screen.getByRole('link', { name: /Maternal Vitals/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Fetal Vitals/ })).toBeInTheDocument();
  });
});
