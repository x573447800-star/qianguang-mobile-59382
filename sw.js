const CACHE_NAME = 'qianguang-v4.0.0';
const ASSETS = [
  './',
  './index.html',
  './studio.js?v=397',
  './styles.css?v=400',
  './app.js?v=400',
  './themes.js?v=397',
  './portraits/02.webp',
  './portraits/strip.webp',
  './themes/jewel/jewel-skin.png',
  './themes/jewel/jewel-face.png',
  './themes/jewel/jewel-makeup.png',
  './themes/jewel/jewel-diary.png',
  './themes/jewel/jewel-settings.png',
  './manifest.json?v=400',
  './icon.svg?v=400',
  './qianguang-mark.svg',
  './qianguang-32.png',
  './qianguang-180.png',
  './qianguang-192.png',
  './qianguang-512.png',
  './pay-wechat-qr.jpg',
  './core/quality-gate.js',
  './core/skin-cv-engine.js',
  './core/baumann-routine-engine.js',
  './core/makeover-presets.js',
  './core/face-score-engine.js',
  './core/membership-engine.js'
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
      const response = await fetch(event.request);
      if (response.ok && url.pathname.startsWith(new URL('./portraits/', self.registration.scope).pathname) && !url.search) {
        await cache.put(event.request, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(event.request, { ignoreSearch: true });
      if (cached) return cached;
      return new Response('资源暂不可用，请联网后重试', { status: 503 });
    }
  })());
});
