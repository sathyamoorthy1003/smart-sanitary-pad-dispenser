const CACHE_NAME = 'spd-platform-v1';

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  // Always bypass cache for API & Razorpay calls
  if (event.request.url.includes('/api/') || event.request.url.includes('razorpay.com')) {
    return;
  }
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
