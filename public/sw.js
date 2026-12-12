// Minimal service worker so the gallery can be installed as an app.
// It deliberately caches NOTHING: this is a private gallery, and no image,
// video or page should be left on the device after someone signs out.

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      // remove any cache an older version might have created
      const keys = await caches.keys();
      await Promise.all(keys.map(k => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

// network only — the browser handles every request normally
self.addEventListener('fetch', () => {});