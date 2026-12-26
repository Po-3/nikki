// スポット（場所の名前）。日記とは「本文に名前が出てくるか」だけでつながる。
// なので、登録する前に書いた日記も、あとから自動でつながる。
// { id, name, aliases: [ほかの呼び方], excluded: [訪問に数えない日記の id], updatedAt }
import { normalize, flatten } from "./search.js";

export const MIN_NAME = 2;
export const MAX_NAME = 40;

let pattern = null;       // すべての名前を長い順に並べた正規表現（「箱根」より「箱根湯本駅」を先に当てる）
let byName = new Map();   // 正規化した名前 → スポット
let cache = new WeakMap();

const namesOf = (s) => [s.name, ...s.aliases];

export function setIndex(spots) {
  byName = new Map();
  for (const s of spots) for (const n of namesOf(s)) if (!byName.has(normalize(n))) byName.set(normalize(n), s);
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  pattern = names.length ? new RegExp(names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "g") : null;
  cache = new WeakMap();
}

export const findByName = (name) => byName.get(normalize(name));

/** 日記の本文に出てくるスポット [{ from, to, spot }] */
export function spotsIn(entry) {
  if (!pattern) return [];
  if (!cache.has(entry)) {
    const { flat, from, to } = flatten(entry.text);
    cache.set(entry, [...flat.matchAll(pattern)].map((m) => ({
      from: from[m.index], to: to[m.index + m[0].length - 1], spot: byName.get(m[0]),
    })));
  }
  return cache.get(entry);
}

export const mentions = (entry, spot) => spotsIn(entry).some((x) => x.spot.id === spot.id);

/** 訪れた日（新しい順）。同じ日に何度書いても1回。先の予定と「数えない」にしたものは除く */
export function visitDays(spot, entries, today) {
  const days = new Set();
  for (const e of entries) {
    if (e.date <= today && !spot.excluded.includes(e.id) && mentions(e, spot)) days.add(e.date);
  }
  return [...days].sort().reverse();
}

const STOP = "\\s@＠、。，．,!！?？()（）「」『』【】\\[\\]/:：;；\"'…";
const TAGGED = new RegExp(`(^|[^A-Za-z0-9._+-])[@＠]([^${STOP}]+)`, "g");

/** 「@箱根湯本駅」の @ を外し、まだ無い名前を返す。メールアドレスの @ には触らない */
export function takeTags(text) {
  const names = [];
  const clean = text.replace(TAGGED, (all, before, name) => {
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
  return m && { start: m.index + m[1].length, query: m[2] };
}
