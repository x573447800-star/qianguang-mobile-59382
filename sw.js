const CACHE_NAME = 'qianguang-v3.9.4';
const ASSETS = [
  './',
  './index.html',
  './studio.js?v=394',
  './styles.css?v=394',
  './app.js?v=394',
  './themes.js?v=394',
  './themes/ivory.jpg',
  './themes/jewel/jewel-skin.png',
  './themes/jewel/jewel-face.png',
  './themes/jewel/jewel-makeup.png',
  './themes/jewel/jewel-diary.png',
  './themes/jewel/jewel-settings.png',
  './manifest.json?v=394',
  './icon.svg?v=394',
  './qianguang-mark.svg',
  './qianguang-32.png',
  './qianguang-180.png',
  './qianguang-192.png',
  './qianguang-512.png',
  './core/quality-gate.js',
  './core/skin-cv-engine.js',
  './core/baumann-routine-engine.js',
  './core/makeover-presets.js',
  './core/face-score-engine.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('qianguang-v') && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    if (event.request.mode !== 'navigate' && !url.pathname.endsWith('version.json')) {
      const hit = await cache.match(event.request);
      if (hit) return hit;
    }
    try {
      return await fetch(event.request);
    } catch {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request, { ignoreSearch: true });
      if (cached) return cached;
      return new Response('资源暂不可用，请联网后重试', { status: 503 });
    }
  })());
});
