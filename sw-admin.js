// PILARK Admin CMS & ERP — Lightweight Network-First Service Worker + Web Push
const CACHE_NAME = "pilark-admin-pwa-v25";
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
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/functions/")) return;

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

// Real Native Web Push Handler (iPhone iOS 16.4+ PWA, Android Chrome/PWA, Desktop)
self.addEventListener("push", (event) => {
  let data = {
    title: "PILARK Admin CMS",
    body: "Ada pembaruan terbaru di PILARK CMS.",
    url: "/admin.html",
    tag: "pilark-live",
    icon: "/apple-touch-icon.png",
    badge: "/favicon-32x32.png",
  };
  if (event.data) {
    try {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    } catch (_) {
      data.body = event.data.text() || data.body;
    }
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: data.icon || "/apple-touch-icon.png",
      badge: data.badge || "/favicon-32x32.png",
      tag: data.tag || "pilark-live",
      renotify: true,
      vibrate: [120, 60, 120],
      data: { url: data.url || "/admin.html" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || "/admin.html";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.includes("/admin.html") && "focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    }),
  );
});
