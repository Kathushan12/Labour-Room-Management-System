/* global self */
// Imported into the generated Workbox service worker (see vite.config.ts). Shows escalation
// alerts while LRMS is closed or the phone is locked. The payload carries identifiers only, so
// no clinical text ever reaches the lock screen.

const TITLE = 'LRMS emergency escalation';
const ICON = '/pwa-192x192.png';

self.addEventListener('push', (event) => {
  let data = null;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    data = null;
  }
  if (!data || data.type !== 'ESCALATION_ALERT' || !data.escalationId) return;

  const bed = data.bedCode || 'not assigned';
  const ref = data.escalationRef || '';
  event.waitUntil(
    self.registration.showNotification(TITLE, {
      body: `Bed ${bed} · ${ref} · Tap to open`,
      // One notification per escalation; a re-send replaces it and alerts again.
      tag: data.escalationId,
      renotify: true,
      requireInteraction: true,
      vibrate: [500, 200, 500, 200, 500],
      icon: ICON,
      badge: ICON,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const open = windows.find((client) => client.url.startsWith(self.location.origin));
      if (open) {
        try {
          await open.focus();
          return;
        } catch {
          // Focus can be refused; opening a new window still brings the alert up.
        }
      }
      await self.clients.openWindow('/');
    })(),
  );
});
