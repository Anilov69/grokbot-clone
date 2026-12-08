// Minimal service worker: caches the app shell for offline start.
// API and WebSocket traffic is never cached.
const CACHE = 'grokbot-shell-v1';
const SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

const isApiPath = (pathname) =>
  pathname === '/api' || pathname.startsWith('/api/') ||
  pathname === '/ws' || pathname.startsWith('/ws/');

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        SHELL.map((url) => cache.add(url).catch(() => undefined)),
      );
      // Precache the hashed JS/CSS referenced by the shell so it can start offline.
      try {
        const res = await fetch('/index.html', { cache: 'no-cache' });
        if (res.ok) {
          const html = await res.clone().text();
          await cache.put('/index.html', res);
          const assets = new Set(
            [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)]
              .map((m) => m[1])
              .filter((u) => !isApiPath(u) && !SHELL.includes(u)),
          );
          await Promise.all(
            [...assets].map((url) => cache.add(url).catch(() => undefined)),
          );
        }
      } catch {
        // Offline install still works with whatever was cached.
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Only GET requests are cacheable; everything else goes straight to the network.
  if (request.method !== 'GET' || request.headers.has('range')) return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isApiPath(url.pathname)) return;
  if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') return;

  // Navigations: network-first so the app updates, cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            const cache = await caches.open(CACHE);
            await cache.put('/', response.clone());
            await cache.put('/index.html', response.clone());
          }
          return response;
        } catch {
          const cached = (await caches.match('/index.html')) || (await caches.match('/'));
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  // Same-origin static assets: cache-first, fall back to network.
  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    })(),
  );
});
