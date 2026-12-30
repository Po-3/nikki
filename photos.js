// 写真。本体と一覧用の小さいものを端末の中に保存し、日記のほうには { id, w, h, taken: 撮った日時（分かるときだけ） } だけを持たせる
import * as db from "./db.js";
import { fromKey, isDateKey, isTime } from "./dates.js";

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
    const taken = await takenAt(file); // 縮めると撮影日時が消えるので、ここで控えておく
    return { id, w: full.w, h: full.h, ...(taken && { taken: `${taken.date} ${taken.time}` }) };
  } finally {
    bitmap.close();
  }
}

/** カメラロールから選んだ、まとめの表紙 { id, w, h }。日記の写真を表紙にしているとき・おまかせのときは undefined。
    どの日記にも付いていない写真なので、写真を片づける所では、必ずこれも「使っている」と数える */
export const ownCover = (trip) => (trip?.coverPhoto && trip.coverPhoto.id === trip.cover ? trip.coverPhoto : undefined);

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
  img.style.setProperty("--ratio", `${photo.w} / ${photo.h}`); // 大きさの決まった枠を、読み込む前から取る（あとから伸びると、見せたい所がずれる）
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

/** どの日記からも、どのまとめの表紙にも使われていない写真を消す。「元に戻す」や書きかけの分を消さないよう、1日は残す */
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
/** 大きい版を残すかを決めるときの、外さない分。小さい版が増えただけで、撮ったばかりの写真まで外さないように */
export const FRESH_DAYS = 30;
export const isFresh = (p) => Date.now() - parseInt(p.id, 10) < FRESH_DAYS * DAY;
export const fullRoom = () => limitBytes() / 4; // 大きい版のために、最低でも残す量

export const sizeOf = (p) => (p.full?.size ?? 0) + p.thumb.size;

export async function usage() {
  const list = await db.getInParts("photos");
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

/* ---------- 撮った日時 ---------- */

/** 写真に書き込まれている撮影日時（Exif）を { date, time } で返す。無ければ null。読むのは先頭だけで、場所などは見ない */
export async function takenAt(file) {
  try {
    const view = new DataView(await file.slice(0, 262144).arrayBuffer());
    if (view.getUint16(0) !== 0xFFD8) return null;
    for (let at = 2; at + 10 < view.byteLength;) {
      const mark = view.getUint16(at), size = view.getUint16(at + 2);
      if (mark === 0xFFE1 && view.getUint32(at + 4) === 0x45786966) return readTaken(view, at + 10);
      if ((mark & 0xFF00) !== 0xFF00 || mark === 0xFFDA) return null;
      at += 2 + size;
    }
  } catch { /* 途中で切れているなど。撮影日時なしとして扱う */ }
  return null;
}
function readTaken(view, base) {
  const little = view.getUint16(base) === 0x4949;
  const u16 = (at) => view.getUint16(base + at, little), u32 = (at) => view.getUint32(base + at, little);
  const find = (dir, tag) => { for (let i = 0, n = u16(dir); i < n; i++) if (u16(dir + 2 + i * 12) === tag) return dir + 2 + i * 12; };
  const main = u32(4), sub = find(main, 0x8769);
  const hit = (sub !== undefined && find(u32(sub + 8), 0x9003)) || find(main, 0x0132); // 撮影日時。無ければ、写真の日時
  if (hit === undefined) return null;
  const text = Array.from({ length: 19 }, (_, i) => String.fromCharCode(view.getUint8(base + u32(hit + 8) + i))).join("");
  const [, y, m, d, time] = text.match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d)/) ?? [];
  const date = `${y}-${m}-${d}`;
  return y > "1990" && isDateKey(date) && isTime(time) ? { date, time } : null;
}

/** 「2026-12-27 11:22」の形か */
export const isTaken = (x) => typeof x === "string" && x.length === 16 && x[10] === " " && isDateKey(x.slice(0, 10)) && isTime(x.slice(11));
export const NEAR = 30; // 続けて撮ったとみなす間（分）
export const minutesOf = ({ date, time }) => fromKey(date).setHours(...time.split(":")) / 60000;

/** 写真を、撮った時刻の近いものどうしに分ける。[{ date, time, files }] を古い順に。撮影日時の無いもの・これから先のものは unknown へ */
export async function groupByTaken(files, now) {
  const shots = await Promise.all(files.map(async (file) => ({ file, taken: await takenAt(file) })));
  const known = shots.filter((x) => x.taken && minutesOf(x.taken) <= minutesOf(now) + 1).sort((a, b) => minutesOf(a.taken) - minutesOf(b.taken));
  const groups = [];
  let last;
  for (const { file, taken } of known) {
    if (last?.date === taken.date && minutesOf(taken) - minutesOf(last) <= NEAR) groups.at(-1).files.push(file);
    else groups.push({ ...taken, files: [file] });
    last = taken;
  }
  return { groups, unknown: shots.filter((x) => !known.includes(x)).map((x) => x.file) };
}
