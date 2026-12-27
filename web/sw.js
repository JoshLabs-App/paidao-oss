// Service worker: lets Android install 拍到 as an app and open it without a connection.
// Network first for the app itself (so updates arrive at once), cached copy when offline;
// the large MediaPipe files under vendor/ never change for a given URL, so cache first.
const CACHE = 'paidao-v1';
const PRECACHE = []; // filled in by scripts/build.mjs: every app file except vendor/

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(['./', ...PRECACHE]).catch(() => {});
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && k !== 'paidao-models') await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const u = e.request;
  const url = new URL(u.url);
  if (u.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/__live' || url.pathname.endsWith('version.json')) return; // dev reload, update check
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (url.pathname.includes('/vendor/')) {
      const hit = await cache.match(u);
      if (hit) return hit;
      const res = await fetch(u);
      if (res.ok) cache.put(u, res.clone());
      return res;
    }
    try {
      const res = await fetch(u);
      if (res.ok) cache.put(u, res.clone());
      return res;
    } catch {
      return (await cache.match(u, { ignoreSearch: true })) || (u.mode === 'navigate' ? cache.match('./', { ignoreSearch: true }) : Response.error());
    }
  })());
});
