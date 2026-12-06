import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Permission, UserRole } from '@lrms/shared';

const auth = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock('../../src/hooks/useAuth.js', () => ({ useAuth: () => auth.value }));

import { ProtectedRoute } from '../../src/components/auth/ProtectedRoute.js';

function renderAt(guard: React.ReactElement) {
  return render(
    <MemoryRouter initialEntries={['/secret']}>
      <Routes>
        <Route path="/secret" element={guard} />
        <Route path="/login" element={<p>login page</p>} />
        <Route path="/unauthorized" element={<p>not allowed</p>} />
        <Route path="/change-password" element={<p>change password</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.value = {
    isAuthenticated: true,
    isLoading: false,
    role: UserRole.NURSE_STAFF,
    permissions: [],
    mustChangePassword: false,
  };
});

describe('ProtectedRoute', () => {
  it('sends a signed-out user to the login page', () => {
    auth.value.isAuthenticated = false;
    renderAt(<ProtectedRoute>secret</ProtectedRoute>);
    expect(screen.getByText('login page')).toBeInTheDocument();
  });

  it('shows a waiting screen while the session is checked', () => {
    auth.value.isLoading = true;
    renderAt(<ProtectedRoute>secret</ProtectedRoute>);
    expect(screen.getByText('Verifying Clinical Session')).toBeInTheDocument();
    expect(screen.queryByText('secret')).not.toBeInTheDocument();
  });

  it('forces a first-login password change', () => {
    auth.value.mustChangePassword = true;
    renderAt(<ProtectedRoute>secret</ProtectedRoute>);
    expect(screen.getByText('change password')).toBeInTheDocument();
  });

  it('blocks a role that is not allowed', () => {
    renderAt(<ProtectedRoute allowedRoles={[UserRole.ADMIN]}>secret</ProtectedRoute>);
    expect(screen.getByText('not allowed')).toBeInTheDocument();
  });

  it('blocks a user without the required permission', () => {
    renderAt(
      <ProtectedRoute requiredPermission={Permission.ANALYTICS_VIEW}>secret</ProtectedRoute>,
    );
    expect(screen.getByText('not allowed')).toBeInTheDocument();
  });

  it('shows the page to an allowed user', () => {
    auth.value.permissions = [Permission.ANALYTICS_VIEW];
    renderAt(
      <ProtectedRoute
        allowedRoles={[UserRole.NURSE_STAFF]}
        requiredPermission={Permission.ANALYTICS_VIEW}
      >
        secret
      </ProtectedRoute>,
    );
    expect(screen.getByText('secret')).toBeInTheDocument();
  });
});
