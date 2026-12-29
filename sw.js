// Lakebook service worker: keeps the app working with no signal and
// remembers map tiles you have already looked at.
const SHELL = 'lakebook-shell-v3';
const TILES = 'lakebook-tiles-v1';
const TILE_CAP = 900;
const TILE_HOSTS = ['server.arcgisonline.com', 'tile.openstreetmap.org', 'basemap.nationalmap.gov'];
const FILES = [
  './', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'lakes.json',
  'lakes/beaver/s1.png',
  'lakes/druid/s1.png',
  'lakes/fowler/s1.png',
  'lakes/lac-la-belle/s1.png',
  'lakes/nagawicka/s1.png',
  'lakes/north/s1.png',
  'lakes/oconomowoc/s1.png',
  'lakes/oconomowoc/s2.png',
  'lakes/okauchee/s1.png',
  'lakes/okauchee/s2.png',
  'lakes/okauchee/s3.png',
  'lakes/pewaukee/s1.png',
  'lakes/pewaukee/s2.png',
  'lakes/pike/s1.png',
  'lakes/pine/s1.png',
  'lakes/silver/s1.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('lakebook-shell-') && k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (TILE_HOSTS.includes(url.hostname)) {
    e.respondWith(tile(req));
  } else if (url.origin === location.origin) {
    e.respondWith(shell(req));
  }
});

async function tile(req) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res && (res.ok || res.type === 'opaque')) {
      cache.put(req, res.clone());
      if (Math.random() < 0.04) trim(cache);
    }
    return res;
  } catch (err) {
    return Response.error();
  }
}

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length <= TILE_CAP) return;
  const extra = keys.length - Math.round(TILE_CAP * 0.85);
  for (const k of keys.slice(0, extra)) await cache.delete(k);
}

async function shell(req) {
  const cache = await caches.open(SHELL);
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 3500);
    const res = await fetch(req, { signal: ctl.signal });
    clearTimeout(t);
    if (res && res.ok) cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') {
      const idx = await cache.match('index.html');
      if (idx) return idx;
    }
    return Response.error();
  }
}
