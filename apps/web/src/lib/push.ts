import { PushSubscriptionDto, VapidPublicKeyResponse } from '@lrms/shared';
import { apiFetch } from '../services/api.js';

/**
 * Lock-screen escalation alerts for doctors (Web Push). The service worker side lives in
 * public/push-sw.js; the API only accepts subscriptions from doctors.
 */

export type LockScreenAlertStatus = 'unsupported' | 'disabled' | 'denied' | 'off' | 'on';

// The dev server has no service worker, so `ready` would never settle there.
const SW_READY_TIMEOUT_MS = 5000;

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

async function getRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!isPushSupported()) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SW_READY_TIMEOUT_MS);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchVapidPublicKey(): Promise<VapidPublicKeyResponse> {
  const res = await apiFetch<VapidPublicKeyResponse>('/push/vapid-public-key');
  if (!res.success || !res.data) {
    throw new Error(res.error?.message || 'Could not reach the alert service.');
  }
  return res.data;
}

function toBase64Url(buffer: ArrayBuffer): string {
  let binary = '';
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function usesKey(subscription: PushSubscription, publicKey: string): boolean {
  const current = subscription.options.applicationServerKey;
  return current !== null && toBase64Url(current) === publicKey.replace(/=+$/, '');
}

/** Subscribes this browser (or reuses its subscription) and registers it for the signed-in doctor. */
async function registerSubscription(): Promise<LockScreenAlertStatus> {
  const { enabled, publicKey } = await fetchVapidPublicKey();
  if (!enabled || !publicKey) return 'disabled';
  const registration = await getRegistration();
  if (!registration) return 'unsupported';

  let subscription = await registration.pushManager.getSubscription();
  // A subscription made with an old server key can no longer be delivered to.
  if (subscription && !usesKey(subscription, publicKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });

  const res = await apiFetch<PushSubscriptionDto>('/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify(subscription.toJSON()),
  });
  if (!res.success) {
    throw new Error(res.error?.message || 'Could not register this device for alerts.');
  }
  return 'on';
}

export async function getLockScreenAlertStatus(): Promise<LockScreenAlertStatus> {
  if (!isPushSupported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const { enabled } = await fetchVapidPublicKey();
  if (!enabled) return 'disabled';
  const registration = await getRegistration();
  if (!registration) return 'unsupported';
  if (Notification.permission !== 'granted') return 'off';
  return (await registration.pushManager.getSubscription()) ? 'on' : 'off';
}

/** Must be called straight from a tap: browsers only show the permission prompt for a gesture. */
export async function enableLockScreenAlerts(): Promise<LockScreenAlertStatus> {
  if (!isPushSupported()) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'off';
  return registerSubscription();
}

/**
 * After every sign-in: re-registers this browser so the server ties it to the new login session
 * (logout removes it there). Only acts once permission was granted earlier. Never throws.
 */
export async function syncLockScreenAlerts(): Promise<void> {
  if (!isPushSupported() || Notification.permission !== 'granted') return;
  try {
    await registerSubscription();
  } catch {
    // The dashboard banner shows the device state; the next sign-in tries again.
  }
}

/** On logout: stop this browser receiving pushes. Never throws. */
export async function unsubscribeLockScreenAlerts(): Promise<void> {
  if (!isPushSupported()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe();
  } catch {
    // The server already forgets this device when the session ends.
  }
}
