/* eslint-disable no-undef */
// ForeverBot Firebase Cloud Messaging Background Service Worker
// Serves lock-screen / closed-tab Android & desktop push notifications cleanly without colliding with VitePWA /sw.js

const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyBVrzTVQdcHbB2G8L39DXbbtb64yfJXhfU',
  authDomain: 'gen-lang-client-0250089335.firebaseapp.com',
  projectId: 'gen-lang-client-0250089335',
  storageBucket: 'gen-lang-client-0250089335.firebasestorage.app',
  messagingSenderId: '742608710018',
  appId: '1:742608710018:web:93e94a3372ca596380079b',
};

let firebaseMessagingInitialized = false;

try {
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
  importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

  if (typeof firebase !== 'undefined' && !firebase.apps.length) {
    firebase.initializeApp(FIREBASE_CONFIG);
  }
  if (typeof firebase !== 'undefined' && firebase.messaging && firebase.messaging.isSupported()) {
    const messaging = firebase.messaging();
    firebaseMessagingInitialized = true;

    messaging.onBackgroundMessage((payload) => {
      const notif = payload.notification || {};
      const data = payload.data || {};
      const title = notif.title || 'ForeverBot · New Customer Message';
      const body = notif.body || 'Tap to view the conversation in Inbox.';
      const customerId = data.customerId || '';
      const targetUrl =
        data.url ||
        (customerId ? `/?nav=inbox&customerId=${encodeURIComponent(customerId)}` : '/?nav=inbox');

      return self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/favicon-32x32.png',
        tag: customerId ? `foreverbot-${customerId}` : 'foreverbot-message',
        renotify: true,
        requireInteraction: false,
        vibrate: [180, 90, 180],
        data: {
          customerId,
          botId: data.botId || '',
          platform: data.platform || '',
          url: targetUrl,
        },
      });
    });
  }
} catch {
  // Fallback handled below via generic 'push' event listener
}

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// Fallback push listener if Firebase compat scripts failed to load offline
self.addEventListener('push', (event) => {
  if (firebaseMessagingInitialized || !event.data) return;
  try {
    const payload = event.data.json();
    const notif = payload.notification || {};
    const data = payload.data || {};
    const title = notif.title || 'ForeverBot · New Message';
    const body = notif.body || 'Tap to open customer chat.';
    const customerId = data.customerId || '';
    const targetUrl =
      data.url ||
      (customerId ? `/?nav=inbox&customerId=${encodeURIComponent(customerId)}` : '/?nav=inbox');

    event.waitUntil(
      self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/favicon-32x32.png',
        tag: customerId ? `foreverbot-${customerId}` : 'foreverbot-message',
        renotify: true,
        data: { customerId, url: targetUrl },
      })
    );
  } catch {
    // Ignore malformed push frames
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const customerId = data.customerId || '';
  const rawUrl =
    data.url ||
    (customerId ? `/?nav=inbox&customerId=${encodeURIComponent(customerId)}` : '/?nav=inbox');

  let targetHref = '/?nav=inbox';
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    targetHref = `${self.location.origin}${parsed.pathname}${parsed.search}`;
  } catch {
    targetHref = `${self.location.origin}/?nav=inbox`;
  }

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            await client.focus();
            client.postMessage({
              type: 'OPEN_CUSTOMER_CHAT',
              customerId,
              url: targetHref,
            });
            return;
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetHref);
        }
        return undefined;
      })
  );
});
