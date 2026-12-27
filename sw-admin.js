// PILARK Admin CMS & ERP — Lightweight Network-First Service Worker
const CACHE_NAME = "pilark-admin-pwa-v1";
const PRECACHE_URLS = [
  "/apple-touch-icon.png",
  "/favicon-512x512.png",
  "/favicon-32x32.png",
  "/favicon.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {})),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Never cache Supabase API, auth, Graph API, or cross-origin dynamic requests
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/functions/")) return;

  // Network-first so CMS/ERP updates always appear immediately
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req)),
  );
});
