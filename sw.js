/* にっき Service Worker — 電波がなくても開けるようにする */
importScripts("./version.js");

// 同じドメインに別のアプリがあっても、そちらのキャッシュは消さない（"nikki-" で始まるものだけ扱う）
const PREFIX = "nikki-";
const CACHE = PREFIX + self.APP_VERSION;
const ASSETS = [
  "./",
  "./style.css",
  "./skins.css",
  "./version.js",
  "./app.js",
  "./db.js",
  "./dates.js",
  "./photos.js",
  "./zoom.js",
  "./hold.js",
  "./zip.js",
  "./search.js",
  "./spots.js",
  "./places.js",
  "./nearby.js",
  "./branches.js",
  "./placekinds.js",
  "./money.js",
  "./poop.js",
  "./topic.js",
  "./gist.js",
  "./links.js",
  "./areas.js",
  "./weather.js",
  "./towns.txt",
  "./sync.js",
  "./drive.js",
  "./syncui.js",
  "./storageui.js",
  "./rescue.js",
  "./typos.js",
  "./typomodel.js",
  "./names.js",
  "./names.txt",
  "./mistakes.js",
  "./tours.js",
  "./yomi.txt",
  "./kana.txt",
  "./crypto.js",
  "./config.js",
  "./vendor/supabase.js",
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

// 共有メニューから渡されたものを預かって、アプリを開く（受け取りは app.js）
const SHARED = "shared-to-nikki";
async function receiveShare(request) {
  const form = await request.formData();
  await caches.delete(SHARED);
  const cache = await caches.open(SHARED);
  const words = [form.get("title"), form.get("text"), form.get("url")].filter((x) => typeof x === "string" && x.trim());
  await cache.put("./shared/text", new Response(words.join("\n")));
  const files = form.getAll("files").filter((f) => f instanceof File);
  await Promise.all(files.map((f, i) => cache.put(`./shared/file-${i}`, new Response(f, { headers: { "Content-Type": f.type || "application/octet-stream" } }))));
  return Response.redirect("./?shared", 303);
}

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method === "POST" && new URL(request.url).pathname.endsWith("/share")) {
    e.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== "GET" || new URL(request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = request.mode === "navigate"
      ? await cache.match("./")
      : await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(request);
    if (res.ok && new URL(request.url).pathname.includes("/stores/")) e.waitUntil(cache.put(request, res.clone())); // 店名の表は、読んだ区画だけ取っておく。次の版で消える
    return res;
  })());
});
