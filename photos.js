// 写真。本体と一覧用の小さいものを端末の中に保存し、日記のほうには { id, w, h } だけを持たせる
import * as db from "./db.js";

// スマホの画面いっぱいに出してきれいに見える大きさ。撮った写真の原本は、写真アプリのほうに残る
const FULL = 1600;
const THUMB = 800;
const DAY = 86400000;
const MB = 1000000;

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) =>
  canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("encode failed")), type, quality));

/** WebP は JPEG の半分ほどで済む。作れないブラウザ（iPhone など）では、頼んでも別の形で返ってくるので JPEG にする */
async function encode(canvas, quality) {
  const blob = await toBlob(canvas, "image/webp", quality);
  return blob.type === "image/webp" ? blob : toBlob(canvas, "image/jpeg", quality);
}

/** 中身の先頭を見て、画像の種類を返す */
export const imageType = (bytes) => {
  const word = (from) => String.fromCharCode(...bytes.subarray(from, from + 4));
  return word(0) === "RIFF" && word(8) === "WEBP" ? "image/webp" : "image/jpeg";
};

async function shrink(bitmap, max, quality) {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { blob: await encode(canvas, quality), w: canvas.width, h: canvas.height };
}

/** 縮小して保存する。描き直すので、撮影場所などの付帯情報は残らない */
export async function addPhoto(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (cause) {
    throw Object.assign(new Error("unreadable photo", { cause }), { name: "UnreadablePhoto" });
  }
  try {
    const full = await shrink(bitmap, FULL, 0.78);
    const thumb = await shrink(bitmap, THUMB, 0.72);
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    await db.put("photos", { id, full: full.blob, thumb: thumb.blob });
    return { id, w: full.w, h: full.h };
  } finally {
    bitmap.close();
  }
}

const urls = new Map();
const thumbUrl = (id) => {
  if (!urls.has(id)) {
    urls.set(id, db.get("photos", id).then((p) => {
      if (!p) throw new Error("photo not found: " + id);
      return URL.createObjectURL(p.thumb);
    }).catch((err) => { urls.delete(id); throw err; }));
  }
  return urls.get(id);
};

const watcher = new IntersectionObserver((seen) => {
  for (const { isIntersecting, target } of seen) {
    if (!isIntersecting) continue;
    watcher.unobserve(target);
    thumbUrl(target.dataset.photo).then((u) => { target.src = u; }, console.error);
  }
}, { rootMargin: "400px" });

/** 画面に入ったときに読み込む小さい写真 */
export function thumbImage(photo) {
  const img = document.createElement("img");
  img.width = photo.w;
  img.height = photo.h;
  img.alt = "";
  img.dataset.photo = photo.id;
  // 読み込む前から同じ大きさの場所を取っておく（あとから画面がずれないように）
  img.src = `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='${photo.w}' height='${photo.h}'/%3E`;
  watcher.observe(img);
  return img;
}

/** 同期で写真が届いたら、出ている枠に入れる */
export function arrived(id) {
  for (const img of document.querySelectorAll("img[data-photo]")) {
    if (img.dataset.photo === id && img.src.startsWith("data:")) thumbUrl(id).then((u) => { img.src = u; }, console.error);
  }
}

/** どの日記からも使われていない写真を消す。「元に戻す」や書きかけの分を消さないよう、1日は残す */
export async function sweep(used) {
  for (const id of await db.getKeys("photos")) {
    if (!used.has(id) && Date.now() - parseInt(id, 10) > DAY) await db.remove("photos", id);
  }
}

/* ---------- この端末で使う量 ----------
   上限を超えたら、長く見ていない写真から大きい版（full）だけを外す。小さい版（thumb）はずっと残す。
   外してよいのはクラウドにあると確かめたものだけなので、外すのは sync.js の仕事 */

const LIMIT_KEY = "nikki-photo-limit";
const SEEN_KEY = "nikki-photo-seen";
export const LIMITS = [100, 200, 500]; // MB

export const limitMB = () => {
  try {
    const n = Number(localStorage.getItem(LIMIT_KEY));
    if (LIMITS.includes(n)) return n;
  } catch { /* 決まった量を使う */ }
  return 200;
};
export const setLimit = (n) => { try { localStorage.setItem(LIMIT_KEY, n); } catch { /* 次に開くと元に戻る */ } };
export const limitBytes = () => limitMB() * MB;

export const sizeOf = (p) => (p.full?.size ?? 0) + p.thumb.size;

export async function usage() {
  const list = await db.getAll("photos");
  return { count: list.length, bytes: list.reduce((n, p) => n + sizeOf(p), 0), small: list.filter((p) => !p.full).length };
}

const readSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY)) ?? {}; } catch { return {}; } };
const writeSeen = (seen) => { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* 撮った順に外すだけ */ } };
export function markSeen(id) { writeSeen({ ...readSeen(), [id]: Date.now() }); }

/** 長く見ていない順に並べる。一度も大きく見ていないものは、入れたときを見たときとする */
export function oldestSeen(list) {
  const seen = readSeen();
  const at = (p) => Math.max(parseInt(p.id, 10), seen[p.id] ?? 0);
  return [...list].sort((a, b) => at(a) - at(b));
}
export function forgetSeen(ids) {
  const seen = readSeen();
  for (const id of ids) delete seen[id];
  writeSeen(seen);
}
