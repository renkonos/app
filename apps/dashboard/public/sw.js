const CACHE_NAME = "renkonos-shell-v1";
const OFFLINE_URL = "/offline.html";
const OFFLINE_ASSETS = ["/offline.html", "/favicon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(OFFLINE_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// Intercept page navigations to show an offline fallback when the network is
// unreachable. Also serve pre-cached offline assets (like /favicon.svg) if requested
// while offline. Everything else (API calls, RSC/loader data, non-offline assets)
// passes straight through so the dashboard never serves stale application state.
self.addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(OFFLINE_URL)),
    );
    return;
  }

  const url = new URL(event.request.url);
  if (OFFLINE_ASSETS.includes(url.pathname)) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request)),
    );
  }
});
