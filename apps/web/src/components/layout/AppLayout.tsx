import React, { useLayoutEffect, useRef, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { UserRole } from '@lrms/shared';
import { AppSidebar } from './AppSidebar.js';
import { AppHeader } from './AppHeader.js';
import { AppFooter } from './AppFooter.js';
import { BottomNav } from './BottomNav.js';
import { useNetworkStatus } from '../../hooks/useNetworkStatus.js';
import { useAuth } from '../../hooks/useAuth.js';
import { useNotifications } from '../../features/notifications/NotificationContext.js';
import { EmergencyAlertBanner } from '../../features/notifications/EmergencyAlertBanner.js';
import { LiveState } from '../status/NetworkStatusIndicator.js';
import { WifiOff } from 'lucide-react';

export const AppLayout: React.FC = () => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const networkStatus = useNetworkStatus();
  const auth = useAuth();
  // AppLayout only renders behind ProtectedRoute, so a signed-in role is always present.
  const currentRole = auth.role as UserRole;
  const { connectionStatus } = useNotifications();

  const offline =
    !networkStatus.browserOnline || (!networkStatus.loading && !networkStatus.apiConnected);
  const liveState: LiveState = offline
    ? 'OFFLINE'
    : connectionStatus === 'CONNECTED'
      ? 'LIVE'
      : 'RECONNECTING';

  const showBottomNav = currentRole !== UserRole.ADMIN;

  // Sticky content below the top bar (patient strip, notification panel) uses its live height,
  // which changes with the emergency banner, the offline strip and the safe-area inset.
  const topBarRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = topBarRef.current;
    if (!el) return;
    const root = document.documentElement;
    const update = () =>
      root.style.setProperty('--app-top-offset', `${el.getBoundingClientRect().height}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--app-top-offset');
    };
  }, []);

  return (
    <div className="min-h-screen bg-slate-50 flex flex-row pl-safe pr-safe">
      {/* Sidebar */}
      <AppSidebar
        currentRole={currentRole}
        isMobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
      />

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <div ref={topBarRef} className="sticky top-0 z-40 bg-white pt-safe">
          <EmergencyAlertBanner />
          <AppHeader
            currentRole={currentRole}
            onMobileToggle={() => setMobileOpen(!mobileOpen)}
            liveState={liveState}
            networkStatus={networkStatus}
          />

          {/* SAF-3: while offline every input on the screen is disabled. */}
          {offline && (
            <div
              role="alert"
              className="bg-red-700 text-white text-xs font-semibold px-4 py-2 flex items-center gap-2"
            >
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              Offline: clinical entry is disabled until the connection returns. Do not rely on this
              screen; check the ward board when back online.
            </div>
          )}
        </div>

        {/* Dynamic Page Content */}
        <main className={`min-w-0 flex-1 ${showBottomNav ? 'pb-20 lg:pb-0' : ''}`}>
          <fieldset disabled={offline} className="contents">
            <Outlet />
          </fieldset>
        </main>

        <AppFooter />
        {showBottomNav && <BottomNav onMore={() => setMobileOpen(true)} />}
      </div>
    </div>
  );
};
