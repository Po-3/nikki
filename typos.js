// 送る前に、打ち間違いかもしれない所を探す。候補は { from, to }（from は文の中にある言葉、to は直したあとの言葉）。
// 手本にするのは、これまでの自分の日記（見つけ方は typomodel.js）、駅・町・施設の名前とカタカナ語の一覧（names.js）、
// 一般によくある書き間違いの表（mistakes.js）。
// すべてこの端末の中で調べ、文はどこにも送らない。
// 「無視する」を押した言葉は { id, word, core, updatedAt } で保存し、どの日記でも、どの端末でも、もう提案しない
import { makeModel, look, even, evenMap } from "./typomodel.js";
import { makeNames, addNames, findNames } from "./names.js";
import { commonMistakes } from "./mistakes.js";
import { urlsIn } from "./links.js";

const OFF_KEY = "nikki-typo-off";
const MAX_TEXT = 1000; // これより長い文（貼り付けなど）は調べない
const MOST = 10;       // 一度に出す数。画面に入りきらない分は、欄の中で送って見る

export const isOn = () => { try { return localStorage.getItem(OFF_KEY) !== "1"; } catch { return true; } };
export const turn = (on) => { try { on ? localStorage.removeItem(OFF_KEY) : localStorage.setItem(OFF_KEY, "1"); } catch { /* 開き直すと戻る */ } };

let model = null, corpus = null;
const known = new Map(); // 覚えた日記の id → 文
/** 日記を1件覚える。直した日記は、前の文を忘れてから覚え直す */
export function learn({ id, text }) {
  const old = known.get(id);
  if (old === text) return;
  model ??= makeModel();
  if (old !== undefined) model.add(old, -1);
  model.add(text);
  known.set(id, text);
  corpus = null;
}
function catchUp(entries) {
  entries.forEach(learn);
  if (known.size === entries.length) return;
  const ids = new Set(entries.map((e) => e.id));
  for (const [id, text] of known) if (!ids.has(id)) { model.add(text, -1); known.delete(id); corpus = null; }
}

let names = null;
/** 名前の一覧を読む。まだ読めていない間は、日記だけを手本にする */
export async function readNames() {
  if (names) return;
  const [list, yomi, kana] = await Promise.all(["names", "yomi", "kana"].map(async (file) => {
    const res = await fetch(`./${file}.txt`);
    if (!res.ok) throw new Error(`${file}.txt ${res.status}`);
    return (await res.text()).split("\n");
  }));
  names = makeNames(list, { yomi, kana });
}

/**
 * そろえた文 t の候補を、確からしい順に返す。{ at, cut, put } は直す所、a・b があれば見せる範囲。
 * 「なおし」と同じ間違い → よくある書き間違い → 「っ」の抜け → 名前の間違い → ふだんの書き方との違い、の順。
 * 一覧にある正しい名前の中は、見慣れなくても直さない。learned は、「なおし」で直したものと、まだ並んでいる候補 [{ from, to }]（wide の形）
 */
export function spot(model, names, corpus, t, written, learned = []) {
  const again = learned.flatMap((f) => {
    const core = coreFix(f), { from, to } = core.from.length < 3 ? f : core, found = [];
    if (!t.includes(from)) return [];
    const wrong = written(from), [a, b] = changedPart(from, to), put = to.slice(a, to.length - (from.length - b));
    if (wrong > 2 && written(to) < wrong * 3) return []; // ふだんから書いている形なら、そこだけの直しだった
    for (let i = t.indexOf(from); i >= 0; i = t.indexOf(from, i + 1)) {
      const start = i - f.from.indexOf(from), whole = t.startsWith(f.from, start) && { a: start, b: start + f.from.length }; // 「なおし」と同じ言葉のまま見せる
      found.push({ at: i + a, cut: b - a, put, kind: "again", u: t.slice(0, i + a) + put + t.slice(i + b), ...whole });
    }
    return found;
  });
  const common = commonMistakes(t).map((x) => ({ ...x, ...readable(t, x.at, x.at + x.cut) }));
  const usual = [...again, ...common, ...look(model, t, corpus, names?.same)];
  if (!names) return usual;
  const { sure, found } = findNames(names, t, written);
  const inName = ({ at, cut }) => sure.some(([a, b]) => b - a >= 4 && a <= at && at + cut <= b);
  const first = (x) => x.kind === "again" || x.kind === "common" || x.kind === "dropped";
  return [...usual.filter(first), ...found, ...usual.filter((x) => !first(x) && !inName(x))];
}

/** 「写真を取った」のように、前の言葉まで見ないと分からない間違いを、分かる長さで見せる範囲 */
function readable(t, at, end) {
  const word = /[\p{sc=Han}々ァ-ヴーA-Za-z0-9]/u, kana = /[ぁ-ん]/;
  let a = at, b = end;
  if (end - at < 4) {
    if (a > 0 && /[はがもをにとの]/.test(t[a - 1]) && word.test(t[a - 2] ?? "")) a--;
    while (a > 0 && at - a < 6 && word.test(t[a - 1]) && (/[はがもをにとの]/.test(t[a]) || word.test(t[a]))) a--;
    while (b < t.length && b - end < 2 && kana.test(t[b])) b++;
  }
  return { a, b };
}

const KINDS = ["ァ-ヴー", "\\p{sc=Han}々ヶ", "A-Za-z0-9"].map((set) => ({ is: new RegExp(`[${set}]`, "u"), alone: (w) => new RegExp(`(?<![${set}])${w}(?![${set}])`, "gu") }));
/** 「マンホールカードゲット」のように続けて書いた言葉を、ふだん1語で書いている「マンホールカード」までに縮める */
function trim(run, a, b, kind) {
  let best = [0, run.length], uses = 0;
  for (let n = run.length; n >= 3; n--) for (const i of new Set([0, run.length - n])) {
    if (i > a || b > i + n || (uses && n < 5)) continue; // 「カード」だけまで縮めると、何のことか分かりにくい
    const count = (corpus.match(kind.alone(run.slice(i, i + n))) ?? []).length;
    if (count >= 3 && count >= uses) { best = [i, i + n]; uses = count; }
  }
  return best;
}
const words = globalThis.Intl?.Segmenter ? new Intl.Segmenter("ja", { granularity: "word" }) : null;
/** 見て分かる長さの言葉にするために、直す所の前と後へ広げる文字数。u は直したあとの文、a から b の手前までが直した所 */
function around(u, a, b) {
  const seed = u[a < b ? a : a - 1] ?? "", kind = KINDS.find((k) => k.is.test(seed));
  let left = a, right = b;
  if (kind) {
    while (left > 0 && kind.is.test(u[left - 1])) left--;
    while (right < u.length && kind.is.test(u[right])) right++;
    const [i, j] = trim(u.slice(left, right), a - left, b - left, kind);
    [left, right] = [left + i, left + j];
  } else if (words) {
    for (const { segment, index } of words.segment(u)) {
      const end = index + segment.length;
      if (index < Math.max(b, a + 1) && end > a) { left = Math.min(left, index); right = Math.max(right, end); }
    }
  }
  const plain = (c) => c !== undefined && /[\p{L}\p{N}ー]/u.test(c);
  for (let turn = 1; right - left < (kind ? 3 : 4) && (plain(u[left - 1]) || plain(u[right])); turn ^= 1) {
    if (plain(u[right]) && (turn || !plain(u[left - 1]))) right++; else left--;
  }
  return [a - left, right - b];
}

/** 文の打ち間違いかもしれない所 */
export function findTypos(text, entries, spots = [], learned = []) {
  if (!isOn() || text.length > MAX_TEXT) return [];
  catchUp(entries);
  if (!model) return [];
  corpus ??= entries.map((e) => even(e.text)).join("\n");
  if (names) addNames(names, spots.map(even), { mine: true });
  const { t, from, to } = evenMap(text), taken = urlsIn(text), found = [];
  const written = (s) => corpus.split(s).length - 1;
  for (const { at, cut, put, u, kind, ...whole } of spot(model, names, corpus, t, written, learned.map((f) => ({ from: even(f.from), to: even(f.to) })))) {
    const [left, right] = kind === "dropped" || whole.b ? [0, 0] : around(u, at, at + put.length);
    const a = whole.a ?? at - left, b = whole.b ?? at + cut + right;
    const x = { from: from[a], to: to[b - 1] };
    if (/\s/.test(put) || isOnlySpace({ from: t.slice(at, at + cut), to: put })) continue;
    if (taken.some((y) => x.from < y.to && y.from < x.to)) continue;
    if (found.some((f) => f.from === text.slice(x.from, x.to))) continue; // 同じ間違いは、1つずつ直す
    taken.push(x);
    // 直す所のほかは、もとの書き方（全角など）のまま残す
    const cutFrom = from[at] ?? text.length, cutTo = cut ? to[at + cut - 1] : cutFrom;
    found.push({ at: x.from, from: text.slice(x.from, x.to), to: text.slice(x.from, cutFrom) + put + text.slice(cutTo, x.to) });
    if (found.length === MOST) break;
  }
  return found.sort((x, y) => x.at - y.at).map(({ from, to }) => ({ from, to }));
}

/** 空白の有無や、半角と全角の空白の違いだけか。書き方の好みなので、打ち間違いとは言わない */
export const isOnlySpace = ({ from, to }) => from.replace(/\s/g, "") === to.replace(/\s/g, "");

/** 直す前と後で違う所。前後の同じ文字を除いた [始まり, 終わり]（from の中での位置） */
function changedPart(from, to) {
  let a = 0, b = 0;
  while (a < from.length && a < to.length && from[a] === to[a]) a++;
  while (b < from.length - a && b < to.length - a && from.at(-1 - b) === to.at(-1 - b)) b++;
  return [a, from.length - b];
}

/**
 * 同じ間違いを見分けるための所 { from, to }。同じ言葉なら、続く言葉が違っても見分けられるように、直す所の前後2文字までにする。
 * 直す所が言葉の端にあるときは、反対側を長く取る（「ガードレール」を無視しても、「マンホールガード」には効かないように）
 */
function coreFix({ from, to }) {
  const [a, b] = changedPart(from, to);
  let start = Math.max(0, a - 2), end = Math.min(from.length, b + 2);
  const lack = 4 - (a - start) - (end - b);
  if (a - start < 2) end = Math.min(from.length, end + lack);
  else start = Math.max(0, start - lack);
  return { from: from.slice(start, end), to: to.slice(start, to.length - (from.length - end)) };
}
/** 「無視する」で覚える所 */
export const coreOf = (f) => coreFix(f).from;

/** 直した記録として残す形。短い直しは、ほかの言葉の中の同じ文字と取り違えないように、文の前後の文字も付けて3文字以上にする */
export function wide({ from, to }, text) {
  const at = text.indexOf(from), plain = (c) => c !== undefined && /[\p{L}\p{N}ー]/u.test(c);
  let a = at, b = at + from.length;
  while (at >= 0 && b - a < 3 && (plain(text[a - 1]) || plain(text[b]))) { if (plain(text[a - 1])) a--; else b++; }
  return at < 0 ? { from, to } : { from: text.slice(a, b), to: text.slice(a, at) + to + text.slice(at + from.length, b) };
}

/** 日記の候補 g を直すことが、f を直すことと同じか。前後の言葉の付き方が違っても、直った文が同じなら同じとみなす */
export function isSameFix(text, g, f) {
  const at = text.indexOf(g.from);
  if (at < 0) return false;
  const { from: core, to: put } = coreFix(f);
  const goal = text.slice(0, at) + g.to + text.slice(at + g.from.length);
  for (let i = text.indexOf(core); i >= 0; i = text.indexOf(core, i + 1)) if (text.slice(0, i) + put + text.slice(i + core.length) === goal) return true;
  return false;
}

/** その候補の直す所が、無視した所（coreOf）に入っているか */
export function isSkipped(text, { from, to }, cores) {
  const at = text.indexOf(from);
  if (at < 0) return false;
  const [a, b] = changedPart(from, to).map((n) => n + at);
  return cores.some((w) => {
    for (let i = text.indexOf(w); i >= 0 && i <= a; i = text.indexOf(w, i + 1)) if (b <= i + w.length) return true;
    return false;
  });
}
