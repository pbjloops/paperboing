const CACHE_PREFIX = 'paperboing-';
const CACHE_NAME = /*__CACHE_NAME__*/ 'paperboing-v2-dev' /*__END_CACHE_NAME__*/;
const INDEX_URL = /*__INDEX_URL__*/ '/index.html' /*__END_INDEX_URL__*/;
const ROOT_URL = /*__ROOT_URL__*/ '/' /*__END_ROOT_URL__*/;
const PRECACHE_URLS = /*__PRECACHE_URLS__*/ [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
] /*__END_PRECACHE_URLS__*/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(
          PRECACHE_URLS.map((url) =>
            url.includes('/assets/') ? url : new Request(url, { cache: 'reload' }),
          ),
        ),
      )
      .then(() => {
        if (!self.registration.active) {
          return self.skipWaiting();
        }
        return undefined;
      }),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;

  // Offline-first navigation (fixes iOS Home-Screen relaunch in Airplane Mode)
  if (req.mode === 'navigate') {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(INDEX_URL, { ignoreSearch: true }).then((cachedIndex) => {
          if (cachedIndex) return cachedIndex;
          return caches.match(req, { ignoreSearch: true }).then((cachedReq) => {
            if (cachedReq) return cachedReq;
            return fetch(req)
              .then((res) => {
                if (res.ok && res.type === 'basic') {
                  cache.put(INDEX_URL, res.clone());
                }
                return res;
              })
              .catch(() =>
                cache
                  .match(ROOT_URL)
                  .then(
                    (rootRes) =>
                      rootRes ||
                      new Response('Offline', {
                        status: 503,
                        headers: { 'Content-Type': 'text/plain' },
                      }),
                  ),
              );
          });
        }),
      ),
    );
    return;
  }

  // Cache-first for same-origin static assets
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache
        .match(req)
        .then((cached) => cached || cache.match(req, { ignoreSearch: true }))
        .then((cached) => {
          if (cached) return cached;
          return fetch(req).then((res) => {
            if (res.ok && res.type === 'basic') {
              cache.put(req, res.clone());
            }
            return res;
          });
        }),
    ),
  );
});
