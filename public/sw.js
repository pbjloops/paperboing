const CACHE_PREFIX = 'paperboing-';
const CACHE_NAME = /*__CACHE_NAME__*/ 'paperboing-v2-dev' /*__END_CACHE_NAME__*/;
const ROOT_URL = /*__ROOT_URL__*/ '/' /*__END_ROOT_URL__*/;
const PRECACHE_URLS = /*__PRECACHE_URLS__*/ [
  '/',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
] /*__END_PRECACHE_URLS__*/;

/**
 * Safari/WebKit aborts navigation if a Service Worker returns a Response with
 * `redirected === true` ("Response served by service worker has redirections
 * (WebKitInternal:0)"). Reconstruct any redirected response cleanly before
 * caching or serving it.
 */
async function cleanResponse(response) {
  if (!response || !response.redirected) {
    return response;
  }
  const hasNullBody =
    response.status === 204 || response.status === 205 || response.status === 304;
  const body = hasNullBody ? null : await response.arrayBuffer();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
}

function isCacheableResponse(response) {
  return Boolean(
    response &&
      response.ok &&
      (response.type === 'basic' || response.type === 'default'),
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        PRECACHE_URLS.map(async (url) => {
          const request = url.includes('/assets/')
            ? url
            : new Request(url, { cache: 'reload' });
          const response = await fetch(request);
          if (!response.ok) {
            throw new Error(`Precache failed (${response.status}): ${url}`);
          }
          const cleaned = await cleanResponse(response);
          await cache.put(url, cleaned);
        }),
      );

      if (!self.registration.active) {
        await self.skipWaiting();
        return;
      }

      const windowClients = await self.clients.matchAll({
        includeUncontrolled: true,
        type: 'window',
      });
      if (windowClients.length === 0) {
        await self.skipWaiting();
      }
    })(),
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

  // Offline-first navigation (fixes iOS Home-Screen relaunch in Airplane Mode
  // and prevents Safari/WebKit redirected-response errors on Cloudflare Pages).
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cachedRoot = await cache.match(ROOT_URL, { ignoreSearch: true });
        if (cachedRoot) {
          return cleanResponse(cachedRoot);
        }
        const cachedReq = await cache.match(req, { ignoreSearch: true });
        if (cachedReq) {
          return cleanResponse(cachedReq);
        }
        try {
          const networkRes = await cleanResponse(await fetch(req));
          if (isCacheableResponse(networkRes)) {
            await cache.put(ROOT_URL, networkRes.clone());
          }
          return networkRes;
        } catch {
          const fallbackRoot = await cache.match(ROOT_URL);
          if (fallbackRoot) {
            return cleanResponse(fallbackRoot);
          }
          return new Response('Offline', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
      })(),
    );
    return;
  }

  // Cache-first for same-origin static assets
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached =
        (await cache.match(req)) || (await cache.match(req, { ignoreSearch: true }));
      if (cached) {
        return cleanResponse(cached);
      }
      const networkRes = await cleanResponse(await fetch(req));
      if (isCacheableResponse(networkRes)) {
        await cache.put(req, networkRes.clone());
      }
      return networkRes;
    })(),
  );
});
