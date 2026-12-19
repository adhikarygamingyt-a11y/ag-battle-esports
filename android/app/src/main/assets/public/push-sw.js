/* AG BATTLE Service Worker Push, FCM Background & Notification Click Handler */
/* Loaded by Workbox via importScripts in vite.config.ts and firebase-messaging-sw.js */

self.addEventListener('push', (event) => {
  let payload = {};
  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = {
        title: 'AG BATTLE',
        body: event.data.text(),
      };
    }
  }

  const notifObj =
    payload.notification && typeof payload.notification === 'object' ? payload.notification : {};
  const dataObj = payload.data && typeof payload.data === 'object' ? payload.data : {};

  const title = String(notifObj.title || dataObj.title || payload.title || 'AG BATTLE');
  const body = String(
    notifObj.body ||
      dataObj.body ||
      dataObj.message ||
      payload.body ||
      payload.message ||
      'New update available in AG BATTLE.'
  );
  const rawIcon = String(notifObj.icon || dataObj.icon || payload.icon || '/pwa-192x192.png');
  const icon =
    rawIcon.startsWith('https://') || rawIcon.startsWith('/') ? rawIcon : '/pwa-192x192.png';
  const badge = '/pwa-192x192.png';
  const notificationId = String(dataObj.notificationId || '');
  const category = String(dataObj.category || '');
  const destination = String(dataObj.destination || '');
  const ticketId = String(dataObj.ticketId || '');
  const tag = String(
    notificationId || dataObj.tag || notifObj.tag || payload.tag || `agbattle-${Date.now()}`
  );
  const rawUrl = String(dataObj.url || notifObj.click_action || payload.url || '/');
  const url = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      const isActivelyViewingPlayerApp = windowClients.some((client) => {
        try {
          const clientUrl = new URL(client.url);
          if (clientUrl.pathname.startsWith('/admin')) return false;
          return client.visibilityState === 'visible' && client.focused;
        } catch {
          return false;
        }
      });

      if (!isActivelyViewingPlayerApp) {
        await self.registration.showNotification(title, {
          body,
          icon,
          badge,
          tag,
          renotify: true,
          requireInteraction: false,
          silent: false,
          dir: 'auto',
          vibrate: [250, 100, 250],
          timestamp: Date.now(),
          actions: [
            {
              action: 'open',
              title: 'Open App',
            },
          ],
          data: {
            url,
            notificationId,
            category,
            destination,
            ticketId,
          },
        });
      }

      for (const client of windowClients) {
        client.postMessage({
          type: 'AG_PUSH_RECEIVED',
          notificationId,
          title,
          body,
          icon,
          url,
          category,
          destination,
          ticketId,
        });
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const notifData = (event.notification && event.notification.data) || {};
  const rawUrl = typeof notifData.url === 'string' ? notifData.url : '/';
  const targetUrl = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          try {
            const clientUrl = new URL(client.url);
            if (!clientUrl.pathname.startsWith('/admin') && 'focus' in client) {
              client.postMessage({
                type: 'AG_NOTIFICATION_CLICKED',
                data: {
                  ...notifData,
                  url: targetUrl,
                },
              });
              return await client.focus();
            }
          } catch {
            // Continue searching
          }
        }
        if (self.clients.openWindow) {
          return await self.clients.openWindow(targetUrl);
        }
        return undefined;
      })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  const key =
    event.oldSubscription &&
    event.oldSubscription.options &&
    event.oldSubscription.options.applicationServerKey;
  if (!key) return;

  event.waitUntil(
    (async () => {
      try {
        const newSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        });
        const windowClients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        });
        for (const client of windowClients) {
          client.postMessage({
            type: 'AG_PUSH_SUBSCRIPTION_CHANGED',
            subscription: newSub.toJSON(),
          });
        }
      } catch {
        // Client will re-sync on next visit
      }
    })()
  );
});
