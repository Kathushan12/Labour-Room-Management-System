import React, { useEffect, useState } from 'react';
import { BellOff, BellRing, CheckCircle2, Loader2 } from 'lucide-react';
import { UserRole } from '@lrms/shared';
import { useAuth } from '../../../hooks/useAuth.js';
import { Button } from '../../../components/ui/button.js';
import {
  LockScreenAlertStatus,
  enableLockScreenAlerts,
  getLockScreenAlertStatus,
} from '../../../lib/push.js';

const OFF_WARNING =
  'Lock-screen alerts are off on this device: you will only get alerts while LRMS is open.';

export const LockScreenAlertsBanner: React.FC = () => {
  const { role } = useAuth();
  const isDoctor = role === UserRole.DOCTOR;
  const [status, setStatus] = useState<LockScreenAlertStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDoctor) return;
    let mounted = true;
    getLockScreenAlertStatus()
      .then((next) => mounted && setStatus(next))
      // The alert service could not be reached; offer the button so a tap can retry.
      .catch(() => mounted && setStatus('off'));
    return () => {
      mounted = false;
    };
  }, [isDoctor]);

  if (!isDoctor || status === null) return null;

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    try {
      setStatus(await enableLockScreenAlerts());
    } catch {
      setError('Could not turn on lock-screen alerts. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (status === 'on') {
    return (
      <p
        role="status"
        className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-xs font-medium text-green-800"
      >
        <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
        Lock-screen alerts are on for this device.
      </p>
    );
  }

  if (status === 'off') {
    return (
      <div className="flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" aria-hidden="true" />
          <div className="space-y-1">
            <p className="text-sm font-semibold text-blue-900">
              Get escalation alerts when your phone is locked
            </p>
            <p className="text-xs text-blue-800">{OFF_WARNING}</p>
            {error && (
              <p role="alert" className="text-xs font-semibold text-red-700">
                {error}
              </p>
            )}
          </div>
        </div>
        <Button onClick={turnOn} disabled={busy} className="w-full shrink-0 sm:w-auto">
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          Turn on lock-screen alerts
        </Button>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900"
    >
      <BellOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-700" aria-hidden="true" />
      <div className="space-y-1">
        <p className="text-sm font-semibold">{OFF_WARNING}</p>
        {status === 'denied' && (
          <p className="text-xs">
            Notifications are blocked for LRMS. Allow them in Chrome site settings, then reopen
            LRMS.
          </p>
        )}
      </div>
    </div>
  );
};
