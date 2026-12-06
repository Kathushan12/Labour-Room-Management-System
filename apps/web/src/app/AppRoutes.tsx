import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import { UserRole, Permission } from '@lrms/shared';
import { AppLayout } from '../components/layout/AppLayout.js';
import { ProtectedRoute } from '../components/auth/ProtectedRoute.js';
import { LoginPage } from '../features/auth/LoginPage.js';
import { UnauthorizedPage } from '../features/auth/UnauthorizedPage.js';
import { EmergencyAlertBanner } from '../features/notifications/EmergencyAlertBanner.js';

// Pages load on first visit so the sign-in screen and the ward views open quickly.
function page<K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) {
  return lazy(() => load().then((module) => ({ default: module[name] })));
}

const ChangePasswordPage = page(
  () => import('../features/auth/ChangePasswordPage.js'),
  'ChangePasswordPage',
);
const PrivacyNoticePage = page(
  () => import('../features/auth/PrivacyNoticePage.js'),
  'PrivacyNoticePage',
);
const DashboardRouter = page(
  () => import('../features/dashboard/DashboardRouter.js'),
  'DashboardRouter',
);
const AdmissionsPage = page(
  () => import('../features/admissions/AdmissionsPage.js'),
  'AdmissionsPage',
);
const AdmissionDetailPage = page(
  () => import('../features/admissions/AdmissionDetailPage.js'),
  'AdmissionDetailPage',
);
const BedBoardPage = page(() => import('../features/beds/BedBoardPage.js'), 'BedBoardPage');
const PatientDetailPage = page(
  () => import('../features/patients/PatientDetailPage.js'),
  'PatientDetailPage',
);
const MaternalObservationsPage = page(
  () => import('../features/observations/MaternalObservationsPage.js'),
  'MaternalObservationsPage',
);
const FetalObservationsPage = page(
  () => import('../features/observations/FetalObservationsPage.js'),
  'FetalObservationsPage',
);
const EmergencyAlertsPage = page(
  () => import('../features/alerts/EmergencyAlertsPage.js'),
  'EmergencyAlertsPage',
);
const AuditLogsPage = page(() => import('../features/audit/AuditLogsPage.js'), 'AuditLogsPage');
const StaffManagementPage = page(
  () => import('../features/staff/StaffManagementPage.js'),
  'StaffManagementPage',
);
const StaffDetailPage = page(
  () => import('../features/staff/StaffDetailPage.js'),
  'StaffDetailPage',
);
const ShiftManagementPage = page(
  () => import('../features/shifts/ShiftManagementPage.js'),
  'ShiftManagementPage',
);
const OperationalDashboardPage = page(
  () => import('../features/analytics/index.js'),
  'OperationalDashboardPage',
);
const AdmissionAnalyticsPage = page(
  () => import('../features/analytics/index.js'),
  'AdmissionAnalyticsPage',
);
const DeliveryAnalyticsPage = page(
  () => import('../features/analytics/index.js'),
  'DeliveryAnalyticsPage',
);
const BedAnalyticsPage = page(() => import('../features/analytics/index.js'), 'BedAnalyticsPage');
const AlosAnalyticsPage = page(() => import('../features/analytics/index.js'), 'AlosAnalyticsPage');
const StaffingAnalyticsPage = page(
  () => import('../features/analytics/index.js'),
  'StaffingAnalyticsPage',
);
const ClinicalAlertAnalyticsPage = page(
  () => import('../features/analytics/index.js'),
  'ClinicalAlertAnalyticsPage',
);
const ReportsAnalyticsPage = page(
  () => import('../features/analytics/index.js'),
  'ReportsAnalyticsPage',
);

// AppLayout shows the emergency banner in its top bar; pages outside it show it here.
const StandaloneLayout: React.FC = () => (
  <>
    <div className="sticky top-0 z-50">
      <EmergencyAlertBanner />
    </div>
    <Outlet />
  </>
);

const PageLoading: React.FC = () => (
  <div role="status" className="p-6 text-sm text-slate-600">
    Loading…
  </div>
);

export const AppRoutes: React.FC = () => {
  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route element={<StandaloneLayout />}>
          {/* Public Authentication Routes */}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/unauthorized" element={<UnauthorizedPage />} />
          <Route path="/privacy" element={<PrivacyNoticePage />} />

          {/* Password Rotation / First-Login Password Change Gate */}
          <Route element={<ProtectedRoute allowPendingPasswordChange />}>
            <Route path="/change-password" element={<ChangePasswordPage />} />
          </Route>
        </Route>

        {/* Protected Staff Application Routes */}
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            {/* Dynamic Role-Based Dashboard */}
            <Route path="/" element={<DashboardRouter />} />

            {/* Patient Admission & Triage */}
            <Route path="/admissions" element={<AdmissionsPage />} />
            <Route element={<ProtectedRoute requiredPermission={Permission.ADMISSIONS_VIEW} />}>
              <Route path="/admissions/:id" element={<AdmissionDetailPage />} />
            </Route>

            {/* Ward Bed Board & Turnover */}
            <Route path="/beds" element={<BedBoardPage />} />

            {/* Ward Shift Scheduling & Duty Roster */}
            <Route path="/shifts" element={<ShiftManagementPage />} />

            {/* Patient Master File */}
            <Route element={<ProtectedRoute requiredPermission={Permission.PATIENTS_VIEW} />}>
              <Route path="/patients/:id" element={<PatientDetailPage />} />
            </Route>

            {/* Clinical Observations */}
            <Route element={<ProtectedRoute requiredPermission={Permission.OBSERVATIONS_VIEW} />}>
              <Route path="/observations/maternal" element={<MaternalObservationsPage />} />
              <Route path="/observations/fetal" element={<FetalObservationsPage />} />
            </Route>

            {/* Emergency Escalations & Notifications */}
            <Route path="/alerts" element={<EmergencyAlertsPage />} />

            {/* Operational Analytics & Hospital Performance Dashboards (Phase 13) */}
            <Route
              path="/analytics"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_VIEW}>
                  <OperationalDashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics/admissions"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_ADMISSIONS_VIEW}>
                  <AdmissionAnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics/deliveries"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_DELIVERIES_VIEW}>
                  <DeliveryAnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics/beds"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_BEDS_VIEW}>
                  <BedAnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics/alos"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_ALOS_VIEW}>
                  <AlosAnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics/staffing"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_STAFFING_VIEW}>
                  <StaffingAnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics/alerts"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_ALERTS_VIEW}>
                  <ClinicalAlertAnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/analytics/reports"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_EXPORT}>
                  <ReportsAnalyticsPage />
                </ProtectedRoute>
              }
            />

            {/* Backward compatibility route for /reports */}
            <Route
              path="/reports"
              element={
                <ProtectedRoute requiredPermission={Permission.ANALYTICS_EXPORT}>
                  <ReportsAnalyticsPage />
                </ProtectedRoute>
              }
            />

            {/* Audit logs (Admin only, REQ-9.6) */}
            <Route
              path="/audit"
              element={
                <ProtectedRoute
                  allowedRoles={[UserRole.ADMIN]}
                  requiredPermission={Permission.REPORTS_VIEW_AUDIT_LOGS}
                >
                  <AuditLogsPage />
                </ProtectedRoute>
              }
            />

            {/* Staff Directory & Authorizations (Admin only) */}
            <Route
              path="/staff"
              element={
                <ProtectedRoute
                  allowedRoles={[UserRole.ADMIN]}
                  requiredPermission={Permission.USERS_VIEW}
                >
                  <StaffManagementPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/staff/:id"
              element={
                <ProtectedRoute
                  allowedRoles={[UserRole.ADMIN]}
                  requiredPermission={Permission.USERS_VIEW}
                >
                  <StaffDetailPage />
                </ProtectedRoute>
              }
            />
          </Route>
        </Route>

        {/* Catch-all redirect */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
};
