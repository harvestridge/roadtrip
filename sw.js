/* Road Trip Map service worker: keeps the app, basemap and trip files on the phone for no-signal driving.
   Bump VERSION whenever you upload changed files so phones pick them up. */
const VERSION = 'rt-1.3.1';
const SHELL = [
  './', './index.html', './app-1.js', './app-2.js', './app-3.js', './manifest.webmanifest', './basemap-us-states.json', './trips/index.json',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  './fonts/bebas-neue-latin-400-normal.woff2', './fonts/ibm-plex-sans-latin-400-normal.woff2',
  './fonts/ibm-plex-sans-latin-500-normal.woff2', './fonts/ibm-plex-sans-latin-600-normal.woff2',
  './fonts/ibm-plex-mono-latin-500-normal.woff2', './fonts/ibm-plex-mono-latin-600-normal.woff2'
];
const IMMUTABLE = /\/(fonts|icons)\/|basemap-us-states\.json$/;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));
    // every trip listed in the index, plus any separate routes file it names
    try {
      const idx = await (await fetch('./trips/index.json', { cache: 'reload' })).json();
      for (const t of idx.trips || []) {
        const url = './trips/' + (t.file || t.id + '.trip.json');
        const r = await fetch(url, { cache: 'reload' });
        if (!r.ok) continue;
        const copy = r.clone(); await c.put(url, r);
        try { const j = await copy.json(); if (j.routes_file) await c.add(new Request('./trips/' + j.routes_file, { cache: 'reload' })); } catch (e) {}
      }
    } catch (e) {}
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION && k.startsWith('rt-')) await caches.delete(k);
    await self.clients.claim();
  })());
});

function timeout(ms) { return new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms)); }

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return; // weather API etc. go straight to the network
  e.respondWith((async () => {
    const c = await caches.open(VERSION);
    if (IMMUTABLE.test(url.pathname)) {
      const hit = await c.match(req, { ignoreSearch: true });
      if (hit) return hit;
      const r = await fetch(req); if (r.ok) c.put(req, r.clone()); return r;
    }
    // app page and trip files: network first (fresh when there's signal), cache when there isn't
    try {
      const r = await Promise.race([fetch(req, { cache: 'no-cache' }), timeout(4000)]);
      if (r.ok) c.put(req, r.clone());
      return r;
    } catch (err) {
      const hit = await c.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await c.match('./index.html') || await c.match('./') : null);
      if (hit) return hit;
      return new Response('Offline and not saved on this phone yet.', { status: 503, headers: { 'Content-Type': 'text/plain' } });
    }
  })());
});
