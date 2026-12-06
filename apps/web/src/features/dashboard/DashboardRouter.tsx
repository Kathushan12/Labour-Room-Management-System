import React from 'react';
import { UserRole } from '@lrms/shared';
import { useAuth } from '../../hooks/useAuth.js';
import { AdminDashboard } from './AdminDashboard.js';
import { DoctorDashboard } from './DoctorDashboard.js';
import { NurseDashboard } from './NurseDashboard.js';

interface DashboardRouterProps {
  role?: UserRole;
}

export const DashboardRouter: React.FC<DashboardRouterProps> = ({ role }) => {
  const auth = useAuth();
  const effectiveRole = role ?? auth.role;

  switch (effectiveRole) {
    case UserRole.DOCTOR:
      return <DoctorDashboard />;
    case UserRole.NURSE_STAFF:
      return <NurseDashboard />;
    case UserRole.ADMIN:
      return <AdminDashboard />;
    default:
      return null;
  }
};
