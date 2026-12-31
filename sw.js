/* にっき Service Worker — 電波がなくても開けるようにする */
importScripts("./version.js", "./files.js");

// 同じドメインに別のアプリがあっても、そちらのキャッシュは消さない（"nikki-" で始まるものだけ扱う）
const PREFIX = "nikki-";
const CACHE = PREFIX + self.APP_VERSION;
// ファイルごとの指紋。一覧を作り直していない版では使わず、全部取り直す（古いファイルが混ざらないように）
const FILES = self.FILES?.version === self.APP_VERSION ? self.FILES : null;
const STORES = `${PREFIX}stores-${FILES?.stores ?? self.APP_VERSION}`; // 店名の表。中身が変わらなければ、次の版でも使う
const ASSETS = [
  "./",
  "./style.css",
  "./skins.css",
  "./version.js",
  "./files.js",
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
  e.waitUntil(fill().then(() => self.skipWaiting()));
});
/** 変わったファイルだけを取り直し、残りは前の版の控えから移す。全部そろってからしまう */
async function fill() {
  const names = (await caches.keys()).filter((k) => k.startsWith(PREFIX) && !k.startsWith(`${PREFIX}stores-`) && k !== CACHE);
  const before = FILES ? await Promise.all(names.map((k) => caches.open(k))) : [];
  const got = await Promise.all(ASSETS.map(async (u) => {
    for (const cache of before) {
      const had = await cache.match(u);
      if (had && FILES.prints[u] === await print(had.clone())) return had;
    }
    const res = await fetch(new Request(u, { cache: "reload" }));
    if (!res.ok) throw new Error(`${u} ${res.status}`);
    return res;
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(got.map((res, i) => cache.put(ASSETS[i], res)));
}
/** 中身の指紋。scripts/make-files.py と同じ作り方にする */
async function print(res) {
  const sum = await crypto.subtle.digest("SHA-256", await res.arrayBuffer());
  return [...new Uint8Array(sum)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE && k !== STORES).map((k) => caches.delete(k))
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
    const stores = new URL(request.url).pathname.includes("/stores/"), cache = await caches.open(stores ? STORES : CACHE);
    const hit = request.mode === "navigate"
      ? await cache.match("./")
      : await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    const res = await fetch(request, stores ? { cache: "reload" } : {}); // 表は長く取っておくので、必ず新しいものを受け取る
    if (res.ok && stores) e.waitUntil(cache.put(request, res.clone())); // 店名の表は、読んだ区画だけ取っておく
    return res;
  })());
});
