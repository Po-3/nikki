// 写真。本体と一覧用の小さいものを端末の中に保存し、日記のほうには { id, w, h } だけを持たせる
import * as db from "./db.js";

const FULL = 2000;
const THUMB = 800;
const DAY = 86400000;

function shrink(bitmap, max, quality) {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const g = canvas.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob(
    (blob) => blob ? resolve({ blob, w: canvas.width, h: canvas.height }) : reject(new Error("encode failed")),
    "image/jpeg", quality));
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
    const full = await shrink(bitmap, FULL, 0.85);
    const thumb = await shrink(bitmap, THUMB, 0.8);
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
  watcher.observe(img);
  return img;
}

/** 同期で写真が届いたら、出ている枠に入れる */
export function arrived(id) {
  for (const img of document.querySelectorAll("img[data-photo]")) {
    if (img.dataset.photo === id && !img.src) thumbUrl(id).then((u) => { img.src = u; }, console.error);
  }
}

/** どの日記からも使われていない写真を消す。「元に戻す」や書きかけの分を消さないよう、1日は残す */
export async function sweep(used) {
  for (const id of await db.getKeys("photos")) {
    if (!used.has(id) && Date.now() - parseInt(id, 10) > DAY) await db.remove("photos", id);
  }
}
