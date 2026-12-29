// 近くの場所の候補を、地図（OpenStreetMap）のほかに2つのデータから足し、支店名の無い店には支店名を付ける。
// 1. まず stores/ の表を見る。各チェーンの公式の店舗一覧を集めた All The Places（CC0）から作ったもの（scripts/make-stores.py）
// 2. 表に無い店は、Overture Maps（無料・キー不要の公開データ）の、同じ場所にある記録から借りる。
//    個人の店も多いので、候補にも足す。約2km四方の区画ごとに読むので、相手に伝わるのは区画だけ。日記の文は送らない
import { placeKind } from "./placekinds.js";
import { closeUp } from "./search.js";

const CATALOG = "https://stac.overturemaps.org/catalog.json"; // 毎月変わる、最新の版の名前
const TILES = "https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles";
const Z = 14;
const SAME = 120;         // 同じ店とみなす、ずれの上限（m）
const BUDGET = 5_000_000; // 1回に読む量の上限（バイト）。都心は1区画で4MBほどになる

/** 今の場所からの距離（m）。建物や公園は、いちばん近い端まで。中にいれば 0 */
export function away({ lat, lon }, e) {
  const b = e.bounds ?? { minlat: e.lat, maxlat: e.lat, minlon: e.lon, maxlon: e.lon };
  const gap = (x, low, high) => Math.max(low - x, 0, x - high);
  return Math.hypot(gap(lat, b.minlat, b.maxlat) * 111000, gap(lon, b.minlon, b.maxlon) * 111000 * Math.cos(lat * Math.PI / 180));
}

/* ---------- 区画のファイル（PMTiles の中の Mapbox Vector Tile）を読む ---------- */
const text = new TextDecoder();
class Reader {
  constructor(bytes, at = 0, end = bytes.length) { Object.assign(this, { bytes, at, end }); }
  get more() { return this.at < this.end; }
  int() {
    let n = 0, unit = 1, b;
    do { b = this.bytes[this.at++]; n += (b & 127) * unit; unit *= 128; } while (b > 127);
    return n;
  }
  part() { const n = this.int(); this.at += n; return new Reader(this.bytes, this.at - n, this.at); }
  text() { return text.decode(this.bytes.subarray(this.at, this.end)); }
  /** 項目を1つずつ。長さの付いた項目は中身の Reader、数の項目は数を渡す */
  *fields() {
    while (this.more) {
      const tag = this.int(), wire = tag & 7;
      if (wire === 0) yield [tag >> 3, this.int()];
      else if (wire === 2) yield [tag >> 3, this.part()];
      else {
        const size = wire === 1 ? 8 : 4, view = new DataView(this.bytes.buffer, this.bytes.byteOffset + this.at, size);
        this.at += size;
        yield [tag >> 3, size === 8 ? view.getFloat64(0, true) : view.getFloat32(0, true)];
      }
    }
  }
}
// 一度読んだ所は端末に取っておき、次からはすぐ出す。新しい版が出たら、まとめて捨てる
const STORE = "map-for-nikki", KEPT = 60, RENEW = 3 * 86400000; // 取っておく数、新しい版が出ていないか見る間隔
async function range(url, from, length) {
  const name = `${url}?${from}-${length}`, box = await caches.open(STORE).catch(() => null);
  const hit = await box?.match(name);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const bytes = await download(url, from, length);
  box?.put(name, new Response(bytes)).then(() => box.keys()).then((keys) => Promise.all(keys.slice(2, Math.max(2, keys.length - KEPT)).map((k) => box.delete(k)))).catch(() => {}); // 先頭の2つは、版の名前と目次
  return bytes;
}
async function release() {
  const box = await caches.open(STORE).catch(() => null), old = await (await box?.match(CATALOG))?.json();
  if (old && Date.now() - old.at < RENEW) return old.latest;
  try {
    const { latest } = await (await fetch(CATALOG, { referrerPolicy: "no-referrer", credentials: "omit", signal: AbortSignal.timeout(10000) })).json();
    if (old && old.latest !== latest) await Promise.all((await box.keys()).map((k) => box.delete(k)));
    await box?.put(CATALOG, new Response(JSON.stringify({ latest, at: Date.now() }))).catch(() => {});
    return latest;
  } catch (err) {
    if (old) return old.latest; // 圏外など
    throw err;
  }
}
async function download(url, from, length) {
  const res = await fetch(url, { headers: { Range: `bytes=${from}-${from + length - 1}` }, referrerPolicy: "no-referrer", credentials: "omit", signal: AbortSignal.timeout(20000) });
  if (res.status !== 206) throw new Error(`店名のデータを読めません（${res.status}）`);
  return new Uint8Array(await res.arrayBuffer());
}
const unzip = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

async function directory(bytes) {
  const r = new Reader(await unzip(bytes)), list = Array.from({ length: r.int() }, () => ({}));
  let id = 0;
  for (const e of list) e.id = id += r.int();
  for (const e of list) e.run = r.int();
  for (const e of list) e.length = r.int();
  list.forEach((e, i) => { const at = r.int(); e.at = at || !i ? at - 1 : list[i - 1].at + list[i - 1].length; });
  return list;
}
/** 区画の通し番号（ヒルベルト曲線の順） */
function tileId(x, y) {
  let id = (4 ** Z - 1) / 3;
  for (let s = 2 ** (Z - 1); s >= 1; s /= 2) {
    const rx = x & s ? 1 : 0, ry = y & s ? 1 : 0;
    id += s * s * ((3 * rx) ^ ry);
    x &= s - 1; y &= s - 1;
    if (!ry) { if (rx) { x = s - 1 - x; y = s - 1 - y; } [x, y] = [y, x]; }
  }
  return id;
}

let opened = null;
/** 版の名前と目次を読む。場所は伝わらないので、測位を待つ間に済ませておける */
export const open = () => opened ??= (async () => {
  const url = `${TILES}/${encodeURIComponent(await release())}/places.pmtiles`;
  const head = await range(url, 0, 16384), view = new DataView(head.buffer), num = (at) => Number(view.getBigUint64(at, true));
  return { url, root: await directory(head.slice(num(8), num(8) + num(16))), leaves: num(40), data: num(56) };
})().catch((err) => { opened = null; throw err; });

/** 区画のファイルの中の位置 { url, at, length }。何も無い区画は null */
async function whereIs(x, y) {
  const { url, root, leaves, data } = await open(), id = tileId(x, y);
  for (let list = root, depth = 0; depth < 4; depth++) {
    const e = list.findLast((e) => e.id <= id);
    if (!e || (e.run && id >= e.id + e.run)) return null;
    if (e.run) return { url, at: data + e.at, length: e.length };
    list = await directory(await range(url, leaves + e.at, e.length));
  }
  return null;
}

const plain = (s) => s.normalize("NFKC").toLowerCase().replace(/株式会社|有限会社|\((?:株|有)\)/g, "").replace(/[\s\-‐‑–—－・･'’.]/g, "");
const BRANCH = /(?:店|営業所|ss)$/;
// 同じ名前で始まる、別の店
const OTHER = /^(?:銀行|薬局|調剤|バイク|ペット|ストア|カフェ|キッズ|フォト|写真|atm|kiosk|レストラン|フードコート)/;

const SURE = 0.6; // データの確からしさ（0〜1）がこれより低いものは使わない
const tidy = (s) => s.normalize("NFKC").replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, "").replace(/\s+/g, " ").trim();

/** 区画の中の店や施設 [{ name, key, kind, lat, lon }]。kind が null のものは、候補には出さない */
function shops(bytes, x, y) {
  const found = [];
  for (const [n, layer] of new Reader(bytes).fields()) {
    if (n !== 3) continue;
    let name = "", size = 4096;
    const keys = [], values = [], features = [];
    for (const [f, v] of layer.fields()) {
      if (f === 1) name = v.text();
      else if (f === 2) features.push(v);
      else if (f === 3) keys.push(v.text());
      else if (f === 4) { const [kind, value] = v.fields().next().value; values.push(kind === 1 ? value.text() : value); }
      else if (f === 5) size = v;
    }
    if (name !== "place") continue;
    const [NAME, STATUS, SCORE, BASIC, TAXONOMY] = ["@name", "operating_status", "confidence", "basic_category", "taxonomy"].map((k) => keys.indexOf(k));
    const primary = new Map(); // 同じ文字列を何度も読み解かない
    for (const feature of features) {
      let title = "", closed = false, spot = null, score = 1, basic = "", detail = -1;
      for (const [f, v] of feature.fields()) {
        if (f === 2) while (v.more) {
          const k = v.int(), at = v.int(), value = values[at];
          if (k === NAME) title = value ?? ""; else if (k === STATUS) closed = /closed/.test(value); else if (k === SCORE) score = value; else if (k === BASIC) basic = value; else if (k === TAXONOMY) detail = at;
        }
        if (f === 4) { v.int(); const step = () => { const n = v.int(); return n % 2 ? -(n + 1) / 2 : n / 2; }; spot = [step(), step()]; }
      }
      const called = tidy(title), key = plain(called);
      if (closed || !spot || !key || score < SURE) continue;
      if (detail >= 0 && !primary.has(detail)) primary.set(detail, JSON.parse(values[detail]).primary);
      const down = Math.PI * (1 - 2 * (y + spot[1] / size) / 2 ** Z);
      found.push({ name: called, key, kind: placeKind(primary.get(detail), basic, called), lat: Math.atan(Math.sinh(down)) * 180 / Math.PI, lon: (x + spot[0] / size) / 2 ** Z * 360 - 180 });
    }
  }
  return found;
}

const read = new Map(); // 区画 → { length, shops() }
function tile(key) {
  if (!read.has(key)) {
    const [x, y] = key.split(",").map(Number);
    read.set(key, whereIs(x, y).then((at) => {
      let list = null;
      return { length: at?.length ?? 0, shops: () => list ??= at ? range(at.url, at.at, at.length).then(unzip).then((b) => shops(b, x, y)) : Promise.resolve([]) };
    }));
  }
  return read.get(key);
}
const tileOf = ({ lat, lon }) => [(lon + 180) / 360 * 2 ** Z, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** Z].map(Math.floor).join();

/* ---------- 公式の店舗一覧の表（stores/） ---------- */
const CELL = 4;       // 1度をいくつに分けてあるか。make-stores.py と同じにする
const OFFICIAL = 150; // 地図と公式の一覧の、位置のずれの上限（m）
// 地図では古い名前や別の書き方が多いもの → 公式の一覧での名前（plain の形）
const ALIAS = { エネオス: "eneos", 出光: "apollostation", 昭和シェル: "apollostation", 昭和シェル石油: "apollostation", コスモ石油: "コスモ" };
const sheets = new Map(); // 区画 → 店の一覧
function sheet(key) {
  if (!sheets.has(key)) {
    const [y, x] = key.split("_").map(Number);
    sheets.set(key, fetch(`./stores/${key}.txt`, { signal: AbortSignal.timeout(10000) }).then(async (res) => {
      if (res.status === 404) return []; // 店の無い区画
      if (!res.ok) throw new Error(`店名の表を読めません（${res.status}）`);
      let brand, wiki, same;
      return (await res.text()).split("\n").flatMap((line) => {
        if (line[0] === ">") { [brand, wiki] = line.slice(1).split("\t"); same = plain(brand); return []; }
        const [a, b, branch] = line.split("\t");
        return branch ? [{ brand, wiki, same, branch, lat: y / CELL + a / 1e5, lon: x / CELL + b / 1e5 }] : [];
      });
    }));
    sheets.get(key).catch(() => sheets.delete(key));
  }
  return sheets.get(key);
}
const sheetOf = ({ lat, lon }) => `${Math.floor(lat * CELL)}_${Math.floor(lon * CELL)}`;

const sameBrand = (item, s) => item.brands.some((n) => { const name = plain(n); return (ALIAS[name] ?? name) === s.same || (s.same.length > 2 && name.startsWith(s.same)); }) || (!!s.wiki && s.wiki === item.wiki);
const fullName = (s) => (plain(s.branch).includes(s.same) ? s.branch : `${s.brand} ${s.branch}`);

/** 同じチェーンの、いちばん近い店の名前。2番目の店と紛らわしいときは付けない */
export function officialName(item, list) {
  const [one, two] = list.filter((s) => sameBrand(item, s)).map((s) => ({ s, far: away(s, item.at) })).filter((n) => n.far <= OFFICIAL).sort((a, b) => a.far - b.far);
  return !one || (two && two.s.branch !== one.s.branch && two.far < one.far * 2 + 10) ? null : fullName(one.s);
}

/** 表だけで分かる、まわりのチェーン店 [{ name, kind, far, store }]。近い順。地図のサービスより先に出せる */
export async function officialNear(here, reach) {
  const up = reach / 111000, side = up / Math.cos(here.lat * Math.PI / 180);
  const keys = new Set([-1, 1].flatMap((a) => [-1, 1].map((b) => sheetOf({ lat: here.lat + a * up, lon: here.lon + b * side }))));
  const found = new Map(); // 区画の端の店は、両方の表に入っている
  for (const s of (await Promise.all([...keys].map(sheet))).flat()) {
    const far = away(here, s), name = fullName(s);
    if (far <= reach && !(found.get(name)?.far <= far)) found.set(name, { name, kind: "", far, store: s });
  }
  return [...found.values()].sort((a, b) => a.far - b.far);
}

/** 地図の一覧に、表にしか無い店を足す */
export function mergeOfficial(items, officials) {
  const missing = officials.filter(({ store }) => !items.some((i) => sameBrand(i, store) && away(store, i.at) <= OFFICIAL));
  return [...items, ...missing.map((o) => ({ ...o, kind: items.find((i) => sameBrand(i, o.store))?.kind ?? "" }))].sort((a, b) => a.far - b.far);
}

/** 店の名前に合う、支店名つきの名前。候補が、書き方の違いではなく2つ以上に割れたら、間違えないように付けない */
export function branchName(item, list) {
  const last = plain(item.name.split(" ").at(-1)); // 「ファッションプラザ パシオス」は「パシオス」でも探す
  return named(plain(item.name), item, list) ?? (last.length >= 3 ? named(last, item, list) : null);
}
function named(base, item, list) {
  const hits = list.filter((s) => BRANCH.test(s.key) && s.key.startsWith(base) && s.key !== base && !OTHER.test(s.key.slice(base.length)) && away(s, item.at) <= SAME);
  const rest = (s) => s.key.slice(base.length).replace(/[ヶが]/g, "ケ");
  const full = hits.reduce((a, b) => (a && rest(a).length >= rest(b).length ? a : b), null); // 「駅前店」と「〇〇駅前店」なら、長いほう
  return full && hits.every((s) => rest(full).endsWith(rest(s))) ? full.name : null;
}

/** まわりの店や施設 [{ name, key, kind, far, lat, lon }]。近い順。今いる区画を読めたら、隣の区画を待たずに some へ渡す */
export async function placesNear(here, reach, some) {
  const up = reach / 111000, side = up / Math.cos(here.lat * Math.PI / 180), home = tileOf(here);
  const [x0, y0] = tileOf({ lat: here.lat + up, lon: here.lon - side }).split(",").map(Number), [x1, y1] = tileOf({ lat: here.lat - up, lon: here.lon + side }).split(",").map(Number);
  const around = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) if (`${x},${y}` !== home) around.push(`${x},${y}`);
  const near = (list) => list.filter((p) => p.kind !== null).map((p) => ({ ...p, far: away(here, p) })).filter((p) => p.far <= reach).sort((a, b) => a.far - b.far);
  const load = async (key) => {
    try { return await (await tile(key)).shops(); } catch (err) { read.delete(key); throw err; }
  };
  const mine = await load(home);
  if (around.length) some(near(mine));
  let spent = (await tile(home)).length;
  const rest = await Promise.all(around.map(async (key) => {
    try {
      const { length } = await tile(key);
      if (spent + length > BUDGET) return [];
      spent += length;
      return await load(key);
    } catch (err) { console.warn(err); return []; }
  }));
  return near([mine, ...rest].flat());
}

/** 3つのデータを、同じ店が重ならないように1つの一覧にする。地図・公式の表・Overture Maps の順に優先する */
export function combine(osm, chains, places, most) {
  markTwins(osm);
  const list = mergeOfficial(osm.filter((i) => !i.twin), chains).map((i) => ({ ...i, key: plain(i.name), spot: i.at ?? i.store }));
  for (const p of places.slice(0, most * 3)) {
    const same = list.find((i) => {
      const gap = away(p, i.spot);
      if (gap > OFFICIAL) return false;
      if (i.key === p.key || (i.store && i.store.same.length > 2 && p.key.startsWith(i.store.same)) || (i.brands?.some((b) => { const k = plain(b); return k.length > 2 && p.key.startsWith(k); }))) return true;
      if (gap > SAME / 2) return false;
      if (i.key.includes(p.key) || p.key.includes(i.key)) return true; // 「仙松」と「らーめん仙松」
      return i.kind === p.kind && gap < 30 && !JA.test(p.name) && JA.test(i.name); // 同じ店の、ローマ字の記録
    });
    if (!same) { list.push({ ...p, spot: p }); continue; }
    if (same.spot.kind && p.key.length > same.key.length && p.key.includes(same.key)) Object.assign(same, { name: p.name, key: p.key, kind: p.kind }); // Overture Maps どうしなら、くわしい名前のほうを残す
    same.kind ||= p.kind;
  }
  return list.sort((a, b) => a.far - b.far).slice(0, most).map((i) => ({ ...i, name: closeUp(i.name) }));
}
const JA = /[ぁ-んァ-ヶ一-龠]/;

const corner = ({ at }) => (at.bounds ? { lat: at.bounds.minlat, lon: at.bounds.minlon } : at);
/** 同じ名前が2つ以上あれば、遠いほうに twin を付ける */
function markTwins(items) {
  const seen = new Set();
  for (const item of items) { const key = plain(item.name); item.twin = seen.has(key); seen.add(key); }
}

/** 支店名の無い店（lacks が付いている）の name を、表の名前に書き換える */
export async function addOfficial(items) {
  await Promise.all(items.filter((i) => i.lacks).map(async (item) => {
    try {
      const name = officialName(item, await sheet(sheetOf(corner(item))));
      if (name) { item.name = name; item.lacks = false; }
    } catch (err) { console.warn(err); }
  }));
  markTwins(items);
}

/** 表に無かった店の name を、Overture Maps の名前に書き換える。読めなければ、元の名前のまま */
export async function addBranches(items) {
  let spent = 0;
  const groups = Map.groupBy(items.filter((i) => i.lacks), (i) => tileOf(corner(i)));
  for (const [key, group] of groups) { // 近い順に並んでいるので、近い区画から読む
    try {
      const t = await tile(key);
      if (spent && spent + t.length > BUDGET) continue;
      spent += t.length;
      const list = await t.shops();
      for (const item of group) { item.name = branchName(item, list) ?? item.name; item.lacks = false; }
    } catch (err) {
      read.delete(key);
      console.warn(err);
    }
  }
  markTwins(items);
}
