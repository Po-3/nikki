// スポット（場所の名前）。日記とは「本文に名前が出てくるか」だけでつながる。
// なので、登録する前に書いた日記も、あとから自動でつながる。
// { id, name, aliases: [ほかの呼び方], excluded: [訪問に数えない日記の id], again: [同じ日でも、別の1回として数える日記の id]（なければ無し）, updatedAt }
// 登録していなくても、場所の名前らしいものは自動で見つけて並べる（auto が付く。保存はしない）。
// 「場所ではない」としたものは { ..., hidden: true } で保存し、もう出さない
import { normalize, flatten, closeUp } from "./search.js";
import { findPlaces, arrivedAt } from "./places.js";
import { urlsIn, ownWords } from "./links.js";

export const MIN_NAME = 2;
export const MAX_NAME = 40;

let pattern = null;       // すべての名前を長い順に並べた正規表現（「箱根」より「箱根湯本駅」を先に当てる）
let byName = new Map();   // 正規化した名前 → スポット
let cache = new WeakMap();
let autoByName = new Map(); // 正規化した名前 → 自動で見つけたスポット
let arrived = null;         // 「〇〇到着」と何度も書いている〇〇。どこに出てきても場所とみなす
let placesOf = new Map();   // 日記の文 → 見つけた場所。日記を読み込み直しても、同じ文なら探し直さない
/** 日記の文から場所を見つけて控える。全部の日記だと時間がかかるので、起動のときは先に少しずつ呼んでおく */
export function readPlaces({ text }) {
  let read = placesOf.get(text);
  if (!read) {
    const own = ownWords(text);
    placesOf.set(text, read = { found: findPlaces(own), arrived: arrivedAt(own) });
  }
  return read;
}
const escape = (n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 日記から見つけた場所のうち、登録も「場所ではない」もしていないもの。setIndex のあとに呼ぶ */
export function findAuto(entries, saved) {
  const hidden = saved.filter((s) => s.hidden);
  const ids = new Set(saved.map((s) => s.id)); // 自動で見つけたあと、名前を直して登録したもの
  const skip = new Set([...byName.keys(), ...hidden.map((s) => s.id.replace(/^auto:/, "")), ...hidden.map((s) => normalize(s.name))]);
  const names = new Map();
  const add = (name) => { const key = normalize(name); if (!skip.has(key) && !names.has(key) && !ids.has(`auto:${key}`)) names.set(key, name); };
  const days = new Map();
  for (const e of entries) {
    const { found, arrived: at } = readPlaces(e);
    for (const p of found) add(p.name);
    for (const n of at) days.set(n, (days.get(n) ?? new Set()).add(e.date));
  }
  if (placesOf.size > entries.length * 2) placesOf = new Map(entries.map((e) => [e.text, readPlaces(e)])); // 消した文、直す前の文の控えを捨てる
  const often = [...days].filter(([, d]) => d.size > 1).map(([n]) => n).filter((n) => !skip.has(normalize(n)));
  often.forEach(add);
  arrived = often.length ? new RegExp(often.sort((a, b) => b.length - a.length).map(escape).join("|"), "g") : null;
  autoByName = new Map([...names].map(([key, name]) => [key, { id: `auto:${key}`, name, aliases: name.includes(" ") ? [name.replace(" ", "")] : [], excluded: [], updatedAt: 0, auto: true }]));
  cache = new WeakMap();
  // 登録した名前にすべて含まれていて、出てくる所が残らないものは並べない
  const used = new Set(often.map((n) => `auto:${normalize(n)}`));
  for (const e of entries) if (readPlaces(e).found.length) for (const x of spotsIn(e)) used.add(x.spot.id);
  return [...autoByName.values()].filter((s) => used.has(s.id));
}

const namesOf = (s) => [s.name, ...s.aliases];

export function setIndex(spots) {
  byName = new Map();
  for (const s of spots) for (const n of namesOf(s)) if (!byName.has(normalize(n))) byName.set(normalize(n), s);
  for (const [n, s] of [...byName]) if (!byName.has(closeUp(n))) byName.set(closeUp(n), s); // 「みどり屋 川越店」で登録してあれば、「みどり屋川越店」と書いた日記にも当てる
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  autoByName = new Map();
  arrived = null;
  pattern = names.length ? new RegExp(names.map(escape).join("|"), "g") : null;
  cache = new WeakMap();
}

export const findByName = (name) => byName.get(normalize(name)) ?? autoByName.get(normalize(name));

/** 日記の本文に出てくるスポット [{ from, to, spot }] */
export function spotsIn(entry) {
  if (!cache.has(entry)) {
    const list = [], text = ownWords(entry.text);
    if (pattern) {
      const { flat, from, to } = flatten(text);
      for (const m of flat.matchAll(pattern)) list.push({ from: from[m.index], to: to[m.index + m[0].length - 1], spot: byName.get(m[0]) });
    }
    // 登録した名前を先に当て、重ならない所にだけ自動で見つけたものを置く
    const place = (from, to, name) => {
      const spot = autoByName.get(normalize(name));
      if (spot && list.every((x) => to <= x.from || from >= x.to)) list.push({ from, to, spot });
    };
    if (autoByName.size) {
      for (const p of readPlaces(entry).found) place(p.from, p.to, p.name);
      if (arrived) for (const m of text.matchAll(arrived)) place(m.index, m.index + m[0].length, m[0]);
    }
    cache.set(entry, list.sort((a, b) => a.from - b.from));
  }
  return cache.get(entry);
}

export const mentions = (entry, spot) => spotsIn(entry).some((x) => x.spot.id === spot.id);

/** 日記を、出てくるスポットごとに分ける。スポットの id → 日記（渡した順） */
export function bySpot(entries) {
  const map = new Map();
  for (const e of entries) for (const id of new Set(spotsIn(e).map((x) => x.spot.id))) {
    if (!map.has(id)) map.set(id, []);
    map.get(id).push(e);
  }
  return map;
}

// すべての日記を分けた結果。スポットごとに全部の日記を見直すと、日記が増えたときに画面が何秒も止まるので、
// 日記（入れ替わったか、増えたか）と名前の一覧（cache）が変わるまで使い回す
let written = {};
function writtenIn(entries) {
  if (written.entries !== entries || written.count !== entries.length || written.cache !== cache) {
    written = { entries, count: entries.length, cache, map: bySpot(entries) };
  }
  return written.map;
}

/**
 * 訪問（新しい順） [{ days: 行った日（新しい順）, list: 数えた日記 }]。同じ日に何度書いても1回。
 * 同じ「まとめ」の中なら、何日に分かれても1回（道の駅に着いて車中泊し、次の日に出発したときなど）。
 * ただし「別の1回」とした日記（spot.again）からは、新しい1回が始まる。
 * 先の予定と「数えない」にしたものは除く。tripOf は、日記の入っているまとめを返す（なければ undefined）。inOrder は、日記を古い順に並べる比べ方
 */
export function visitsTo(spot, entries, today, tripOf, inOrder) {
  const list = (writtenIn(entries).get(spot.id) ?? []).filter((e) => e.date <= today && !spot.excluded.includes(e.id));
  const days = new Map(); // 行った日 → まとめ
  for (const e of list) {
    const trip = tripOf(e), other = days.get(e.date);
    // 出発の前や帰宅のあとにも書いた日は、まとめのほうに入れる。1日に2つのまとめがあれば、先に始まったほう
    if (!other || (trip && trip.start < other.start)) days.set(e.date, trip);
  }
  const groups = Map.groupBy(list, (e) => days.get(e.date)?.id ?? e.date);
  const again = new Set(spot.again);
  const visits = [...groups.values()].flatMap((group) => {
    if (!group.some((e) => again.has(e.id))) return [group];
    const parts = [];
    for (const e of group.toSorted(inOrder)) if (!parts.length || again.has(e.id)) parts.push([e]); else parts.at(-1).push(e);
    return parts.reverse(); // 同じ日の中でも、新しい順
  });
  return visits.map((part) => ({ days: [...new Set(part.map((e) => e.date))].sort().reverse(), list: part }))
    .sort((a, b) => b.days[0].localeCompare(a.days[0]));
}

const LEFT = /^[\s、]*(?:を|から)?[\s、]*(?:出発|出た|出る|出て|発(?![売見表券送])|後に|あとに|離れ|帰)/;
const ANYWHERE = /^(?:駐車場|ホテル|旅館|センター|病院|薬局|公園|駅|市役所|役場|図書館)$/; // どこのことか分からない、ふつうの言葉
/** その日のうちに、別の場所をはさんで、また書いた日記か。「〇〇を出発」のような、そこを離れた記録は除く。day は、その日の日記（古い順） */
export function cameBack(spot, entry, day) {
  if (ANYWHERE.test(spot.name)) return false;
  const at = day.indexOf(entry), here = spotsIn(entry), first = here.findIndex((x) => x.spot.id === spot.id);
  const last = day.findLastIndex((e, i) => i < at && mentions(e, spot));
  if (first < 0 || last < 0 || LEFT.test(ownWords(entry.text).slice(here[first].to))) return false;
  const before = spotsIn(day[last]);
  return first > 0 || day.slice(last + 1, at).some((e) => spotsIn(e).length) || before.at(-1).spot.id !== spot.id;
}

const STOP = "\\s@＠、。，．,!！?？()（）「」『』【】\\[\\]/:：;；\"'…";
const TAGGED = new RegExp(`(^|[^A-Za-z0-9._+-])[@＠]([^${STOP}]+)`, "g");

/** 「@箱根湯本駅」の @ を外し、まだ無い名前を返す。メールアドレスやURLの @ には触らない */
export function takeTags(text) {
  const names = [], urls = urlsIn(text);
  const clean = text.replace(TAGGED, (all, before, name, at) => {
    if (urls.some((u) => at >= u.from && at < u.to)) return all;
    const length = [...name].length;
    if (length < MIN_NAME || length > MAX_NAME) return all;
    // 「@箱根湯本駅でお昼」と続けて書いても、登録済みの名前で始まっていれば新しくは作らない
    const known = [...byName.keys()].some((n) => normalize(name).startsWith(n));
    if (!known && !names.some((n) => normalize(n) === normalize(name))) names.push(name);
    return before + name;
  });
  return { text: clean, names };
}

/** カーソルの直前が「@なにか」なら、その範囲と文字 */
export function tagAt(text, caret) {
  const m = /(^|[^A-Za-z0-9._+-])[@＠]([^\s@＠]*(?: [A-Za-z0-9][^\s@＠]*)*)$/.exec(text.slice(0, caret));
  return m && !/https?:\/\/\S*$/i.test(text.slice(0, m.index + 1)) ? { start: m.index + m[1].length, query: m[2] } : null;
}
