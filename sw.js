/* にっき Service Worker — 電波がなくても開けるようにする */
importScripts("./version.js");

// 同じドメインに別のアプリがあっても、そちらのキャッシュは消さない（"nikki-" で始まるものだけ扱う）
const PREFIX = "nikki-";
const CACHE = PREFIX + self.APP_VERSION;
const ASSETS = [
  "./",
  "./style.css",
  "./version.js",
  "./app.js",
  "./db.js",
  "./dates.js",
  "./photos.js",
  "./zip.js",
  "./search.js",
  "./spots.js",
  "./manifest.webmanifest",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = request.mode === "navigate"
      ? await cache.match("./")
      : await cache.match(request, { ignoreSearch: true });
    return hit || fetch(request);
  })());
});
