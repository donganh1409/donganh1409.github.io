// ViSO service worker: works offline after the first visit.
// HTML and JS are network-first (so updates land immediately), assets cache-first.
const CACHE = 'viso-beta-v3';
const CORE = ['./', './index.html', './css/viso.css', './js/app.js', './js/ui.js', './js/widget.js', './js/engine.js', './js/nlu.js', './js/timeparse.js', './js/voice.js', './js/context.js', './js/store.js', './js/llm.js', './js/google.js', './js/demo.js', './js/icons.js', './js/i18n.js', './assets/logo.png', './assets/icon-192.png', './manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const networkFirst = /\.(html|js|css|webmanifest)$/.test(url.pathname) || url.pathname.endsWith('/');
  if (networkFirst) {
    e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
  } else {
    e.respondWith(caches.match(e.request).then((m) => m || fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })));
  }
});
