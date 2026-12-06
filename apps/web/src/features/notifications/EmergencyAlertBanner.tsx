import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useNotifications } from './NotificationContext.js';
import { AlertTriangle, ExternalLink, X } from 'lucide-react';

export const EmergencyAlertBanner: React.FC = () => {
  const { activeEmergency, dismissEmergencyBanner } = useNotifications();
  const navigate = useNavigate();

  if (!activeEmergency) return null;

  const handleAction = () => {
    if (activeEmergency.admissionId) {
      navigate(`/admissions/${activeEmergency.admissionId}`);
    }
    dismissEmergencyBanner();
  };

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="bg-rose-700 text-white px-4 py-3 shadow-lg flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b-2 border-rose-900 duration-200"
    >
      <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
        <div className="p-1.5 bg-rose-800 rounded-lg shrink-0 animate-pulse">
          <AlertTriangle className="w-5 h-5 text-white" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="whitespace-nowrap text-xs font-black uppercase tracking-wider bg-rose-900 px-2 py-0.5 rounded text-rose-100 border border-rose-600">
              ACUTE EMERGENCY
            </span>
            <span className="text-sm font-bold line-clamp-2">{activeEmergency.title}</span>
          </div>
          <p className="text-xs text-rose-100 line-clamp-2 mt-0.5">{activeEmergency.safeMessage}</p>
        </div>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {activeEmergency.admissionId && (
          <button
            onClick={handleAction}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-rose-800 hover:bg-rose-50 text-xs font-bold rounded-lg shadow-sm transition-colors"
          >
            <span>View Episode</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          onClick={dismissEmergencyBanner}
          className="p-1.5 text-rose-200 hover:text-white rounded-lg hover:bg-rose-800 transition-colors"
          title="Dismiss banner"
          aria-label="Dismiss emergency banner"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
