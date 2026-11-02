// Jot's offline shell: the page and its build files, so Jot opens with no signal. The speech model is cached
// separately by the speech library. Nothing here ever sends data anywhere.
const CACHE = 'jot-shell-v1';

// First visit: keep every app file right away (precache.json is written by the build), so the next open works offline.
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const files = await fetch('/precache.json').then((r) => r.json()).catch(() => []);
    await (await caches.open(CACHE)).addAll(['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/apple-touch-icon.png', ...files]);
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('jot-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  const keep = (key) => (res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); }
    return res;
  };
  // The page: network first, so an update shows at once; the saved copy when offline.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(keep('/')).catch(() => caches.match('/', { ignoreVary: true }).then((hit) => hit || Response.error())));
    return;
  }
  // Hashed build files and icons never change under one name: cache first (ignoring Vary: module scripts send an
  // Origin header that the install-time copies did not, and some hosts vary on it).
  e.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then(keep(req))));
});
