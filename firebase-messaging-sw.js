/* Tempo service worker — static caching, offline scheduled reminders, and Firebase push (FCM). */
self.importScripts('./firebase-config.js');
self.importScripts('https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js');
self.importScripts('https://www.gstatic.com/firebasejs/9.23.0/firebase-messaging-compat.js');

const CACHE = 'tempo-static-v13';
const ASSETS = ['./', './index.html', './styles.css', './extras.css', './wordmark.css', './todos.css', './themes.css', './app.js', './fixes.js', './install.js', './firebase.js', './notifications.js', './calendar.js', './manifest.webmanifest', './favicon.svg', './apple-touch-icon.png', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => e.waitUntil(
  caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting())
));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim())
    .then(() => rearmFromCache())
));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request);
      if (fresh && fresh.ok) cache.put(e.request, fresh.clone()).catch(() => {});
      return fresh;
    } catch (err) {
      const cached = await cache.match(e.request);
      if (cached) return cached;
      return e.request.mode === 'navigate' ? cache.match('./index.html') : Response.error();
    }
  })());
});

/* ---- scheduled offline reminders (Notification Triggers API) ---- */

const triggerCache = 'tempo-trigger-cache';

function supportsTriggers() {
  return typeof self.TimestampTrigger !== 'undefined' && 'showTrigger' in Notification.prototype;
}

self.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'TEMPO_TRIGGERS') return;
  e.waitUntil(handleTriggerMessage(e.data));
});

async function handleTriggerMessage(data) {
  try {
    const cache = await caches.open(triggerCache);
    await cache.put('data', new Response(JSON.stringify({ enabled: !!data.enabled, triggers: data.triggers || [] })));
    await armTriggers();
  } catch (err) { console.warn('Tempo: trigger message failed', err); }
}

async function rearmFromCache() {
  try {
    const c = await caches.open(triggerCache);
    const r = await c.match('data');
    if (!r) return;
    const data = await r.json();
    if (!Array.isArray(data.triggers)) return;
    await armTriggers();
  } catch (err) {}
}

async function armTriggers() {
  if (!supportsTriggers()) return;
  try {
    const cache = await caches.open(triggerCache);
    const r = await cache.match('data');
    const stored = r ? await r.json() : null;
    const list = (stored && stored.enabled && Array.isArray(stored.triggers)) ? stored.triggers : [];

    /* drop any scheduled reminders we previously armed so edited/removed blocks don't go stale */
    const pending = await self.registration.getNotifications({ includeTriggered: false });
    const ours = pending.filter((n) => n.tag && n.tag.indexOf('tempo-') === 0);
    await Promise.all(ours.map((n) => n.close()));

    const now = Date.now();
    for (const t of list) {
      if (!isFinite(t.time) || t.time <= now) continue;
      await self.registration.showNotification(t.title || 'Tempo', {
        body: t.body || '',
        icon: t.icon || './favicon.svg',
        badge: t.icon || './favicon.svg',
        tag: t.tag || '',
        data: { url: t.url || './', id: t.id || '' },
        showTrigger: new TimestampTrigger(t.time)
      });
    }
  } catch (err) { console.warn('Tempo: armed triggers failed', err); }
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  const fcm = data.FCM_MSG && data.FCM_MSG.data ? data.FCM_MSG.data : {};
  const url = data.url || fcm.url || './';
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      for (const win of wins) {
        if (win.url && win.url.indexOf(self.location.origin) === 0) {
          return win.focus();
        }
      }
      return clients.openWindow(url);
    })
  );
});

/* ---- Firebase Cloud Messaging (background messages) ---- */

if (self.TEMPO_FIREBASE_CONFIG && self.firebase) {
  try {
    firebase.initializeApp(self.TEMPO_FIREBASE_CONFIG);
    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      /* The SDK displays notification payloads itself. Only hand-display
         data-only messages so Safari never gets a duplicate. */
      if (payload && payload.notification) return;
      const d = (payload && payload.data) || {};
      const tag = d.tag || 'tempo-push';
      const opts = {
        body: d.body || '',
        icon: d.icon || './favicon.svg',
        badge: d.icon || './favicon.svg',
        tag: tag,
        data: { url: d.url || './', id: d.id || '' }
      };
      return self.registration.showNotification(d.title || 'Tempo', opts);
    });
  } catch (err) {
    console.warn('Tempo: FCM init in service worker failed', err);
  }
}