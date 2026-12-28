// これまでの日記の「文字のつながり方」を覚えて、打ち間違いらしい所を探す。計算はすべてこの端末の中で行い、どこにも送らない。
// 1文字だけ直すと、ふだんよく書いているつながりになる所を候補にする（「マンホールガ」は書いたことがなく「マンホールカ」は何度も書いている、など）
const LONG = 6;         // 何文字のつながりまで数えるか
const SMOOTH = 3;       // 書いた回数が少ないつながりを、どれくらい控えめに見るか
const EDGE = "\n";

/** 全角英数などをそろえ、空白をまとめた文と、もとの文での位置 */
export function evenMap(text) {
  let t = "";
  const from = [], to = [];
  let at = 0;
  for (const ch of text) {
    const blank = /\s/.test(ch);
    if (!blank || !t.endsWith(EDGE)) for (const c of (blank ? EDGE : ch.normalize("NFKC")).split("")) { t += c; from.push(at); to.push(at + ch.length); }
    at += ch.length;
  }
  return { t, from, to };
}
export const even = (s) => evenMap(s).t;

/** つながりごとの回数。文字列のまま持つと重いので、2つの数（置き場所と確かめ用）に変えて表に入れる */
export function makeModel(bits = 22) {
  const size = 1 << bits, mask = size - 1;
  const marks = new Uint32Array(size), counts = new Uint16Array(size);
  let total = 0;
  const start1 = 0x811c9dc5, start2 = 0x9e3779b9;
  const step1 = (h, c) => { h = Math.imul(h ^ c, 0x01000193); return h ^ (h >>> 15); };
  const step2 = (h, c) => { h = Math.imul(h + c, 0x85ebca6b); return h ^ (h >>> 13); };
  const slot = (h1, h2) => {
    const mark = (h2 >>> 0) || 1;
    let at = (h1 ^ (h1 >>> 9)) & mask;
    while (marks[at] && marks[at] !== mark) at = (at + 1) & mask;
    return [at, mark];
  };
  const add = (text, n = 1) => {
    const t = EDGE + even(text) + EDGE;
    total += n * t.length;
    for (let i = 0; i < t.length; i++) {
      let h1 = start1, h2 = start2;
      for (let k = i; k < t.length && k < i + LONG; k++) {
        const c = t.charCodeAt(k);
        h1 = step1(h1, c); h2 = step2(h2, c);
        const [at, mark] = slot(h1, h2);
        marks[at] = mark;
        const v = counts[at] + n;
        counts[at] = v < 0 ? 0 : v > 65535 ? 65535 : v;
      }
    }
  };
  /** t の a から b の手前までを書いた回数 */
  const count = (t, a, b) => {
    if (a === b) return total;
    let h1 = start1, h2 = start2;
    for (let k = a; k < b; k++) { const c = t.charCodeAt(k); h1 = step1(h1, c); h2 = step2(h2, c); }
    const [at] = slot(h1, h2);
    return counts[at];
  };
  /** 直前の文字から見た、t[i] の出やすさ（対数。0に近いほど自然） */
  const ease = (t, i) => {
    let p = 1 / 6000;
    for (let n = 0; n < LONG && i - n >= 0; n++) {
      const before = count(t, i - n, i);
      if (before <= 0) break;
      p = (count(t, i - n, i + 1) + SMOOTH * p) / (before + SMOOTH);
    }
    return Math.log(p);
  };
  return { add, count, ease };
}

const PAIRS = {
  daku: "かがきぎくぐけげこごさざしじすずせぜそぞただちぢつづてでとどはばひびふぶへべほぼはぱひぴふぷへぺほぽばぱびぴぶぷべぺぼぽ",
  small: "つっやゃゆゅよょあぁいぃうぅえぇおぉ",
};
const ROWS = ["あいうえお", "かきくけこ", "さしすせそ", "たちつてと", "なにぬねの", "はひふへほ", "まみむめも", "やゆよ", "らりるれろ", "わをんー"];
const kata = (s) => s.replace(/[ぁ-ん]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60));
const swaps = new Map();
const swap = (a, b, kind) => { if (a !== b) { const m = swaps.get(a) ?? new Map(); if (!m.has(b)) m.set(b, kind); swaps.set(a, m); } };
for (const form of [(s) => s, kata]) {
  for (const [kind, s] of Object.entries(PAIRS)) for (let i = 0; i < s.length; i += 2) { swap(form(s[i]), form(s[i + 1]), kind); swap(form(s[i + 1]), form(s[i]), kind); }
  for (const row of ROWS) for (const a of form(row)) for (const b of form(row)) swap(a, b, "flick");
}
/** 打ち間違えて入れ替わりやすい、かなどうしか（濁点・小さい字・同じキーの字） */
export const isNearKana = (a, b) => !!swaps.get(a)?.has(b);
const HIRA = [..."ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろわをんー"];
const KATA = HIRA.map(kata);
const isKana = (c) => /[ぁ-んァ-ヴー]/.test(c ?? "");
const COST = { daku: 8, small: 8, flick: 10.5, double: 7, flip: 9.5, missing: 10.5, han: 9, sound: 12 }; // 起きにくい間違いほど大きい

/** i の所を1か所だけ直す方法 [消す文字数, 入れる文字, 種類] */
function* edits(t, i) {
  const c = t[i], before = t[i - 1];
  if (c !== EDGE) {
    for (const [to, kind] of swaps.get(c) ?? []) yield [1, to, kind];
    if (c === before) yield [1, "", "double"];
    const next = t[i + 1];
    if (next !== EDGE && next !== undefined && c !== next && isKana(c) && isKana(next)) yield [2, next + c, "flip"];
  }
  if (isKana(c) || isKana(before)) {
    if (/[ァ-ヴー]/.test(before + c)) for (const k of KATA) yield [0, k, "missing"];
    if (/[ぁ-ん]/.test(before + c)) for (const k of HIRA) yield [0, k, "missing"];
  }
}

const isHan = (c) => /[\p{sc=Han}々ヶ]/u.test(c ?? "");
/** 助詞を足すだけの直しは、打ち間違いではなく書き方の違いであることが多い */
const isStyle = (kind, c) => kind === "missing" && /^[はがをにでとのもへやかよねなさ]$/.test(c);

// 「っ」の抜け。ふだんの日記にも多く、前後のつながりだけでは見分けられないので、形で見つける
const DROPPED = [
  [/だた(?=けど|から|な|よ|ね|の|し|[^ぁ-ん]|$)/g, "だった"],
  [/(?<=[^ぁ-ん]|^|も|て|が)よかた/g, "よかった"],
  [/もらた(?![ぁ-ん]?か)/g, "もらった"],
  [/しまた(?=けど|から|よ|[^ぁ-ん]|$)/g, "しまった"],
  [/しまてた/g, "しまってた"],
];

const SEEN = 25; // 元の形も書いたことがあるなら、直した形はその何倍も書いていること（前に同じ打ち間違いを送っていても見つけるため）
const FLOOR = -2, FLOOR_SEEN = -14; // どれくらい自然になれば候補にするか。書いたことがある形は、そのぶん差が小さく出る
const NEED = { han: 12, sound: 3 }; // 直した形を書いた回数。漢字は、似た別の言葉（地名など）のことが多いので厳しくする
const OFTEN = 4;

/**
 * 直すと、ふだん書いているつながりになる所 [{ at, cut, put, gain, u }] を、確からしい順に返す。u は直した文。
 * 条件は「前後2文字まで含めた元の形を、ほとんど書いたことがない」「直した形は、5文字のつながりで何度も書いている」
 * corpus は、これまでの日記をつないだ文。漢字の取り違えの相手を、この中から探す。same は同じ読みの漢字（変換の間違いで入れ替わりやすい）
 */
export function look(model, clean, corpus = "", same = null) {
  const t = EDGE + clean + EDGE, out = [], now = [];
  const easeNow = (i) => (now[i] ??= model.ease(t, i));
  const spanMax = (s, a, b, n) => { // a から b の手前までを含む n 文字のつながりの、いちばん多い回数
    let most = 0;
    for (let i = Math.max(0, b - n); i <= a && i + n <= s.length; i++) most = Math.max(most, model.count(s, i, i + n));
    return most;
  };
  const weigh = (at, cut, put, kind, seen) => {
    const u = t.slice(0, at) + put + t.slice(at + cut), end = at + put.length;
    const [a, b] = put ? [at, end] : [at - 1, at + 1]; // 消しただけのときは、つながった前後の2文字で見る
    if (!model.count(u, Math.max(0, at - 2), Math.min(u.length, end + 2))) return;
    const proof = spanMax(u, a, b, 5);
    if (proof < (NEED[kind] ?? OFTEN) || proof < seen * SEEN) return;
    let gain = -COST[kind];
    for (let j = at; j < Math.min(t.length, at + cut + LONG - 1); j++) gain -= easeNow(j);
    for (let j = at; j < Math.min(u.length, end + LONG - 1); j++) gain += model.ease(u, j);
    if (gain >= (seen > 0 ? FLOOR_SEEN : FLOOR)) out.push({ at: at - 1, cut, put, kind, gain, u: u.slice(1, -1) });
  };
  for (let at = 1; at < t.length; at++) {
    const seen = [0, 1, 2].map((cut) => (at + cut >= t.length ? Infinity : Math.max(
      model.count(t, Math.max(0, at - 2), Math.min(t.length, at + cut + 2)),
      spanMax(t, cut ? at : at - 1, cut ? at + cut : at + 1, 4) - 1)));
    if (Math.min(...seen) * SEEN > 65535) continue;
    for (const [cut, put, kind] of edits(t, at)) if (!isStyle(kind, put)) weigh(at, cut, put, kind, seen[cut]);
    if (seen[1] <= 0 && isHan(t[at]) && corpus) {
      const near = [t.slice(Math.max(0, at - 2), at), t.slice(at + 1, at + 3)].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const others = new Set([...corpus.matchAll(new RegExp(`${near[0]}([\\p{sc=Han}])${near[1]}`, "gu"))].map((m) => m[1]));
      for (const c of others) if (c !== t[at] && c.length === 1) weigh(at, 1, c, same?.get(t[at])?.has(c) ? "sound" : "han", 0);
    }
  }
  for (const [shape, put] of DROPPED) for (const m of clean.matchAll(shape)) {
    out.push({ at: m.index, cut: m[0].length, put, kind: "dropped", gain: 99, u: clean.slice(0, m.index) + put + clean.slice(m.index + m[0].length) });
  }
  return out.sort((a, b) => b.gain - a.gain);
}
