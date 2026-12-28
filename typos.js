// 送る前に、打ち間違いかもしれない所を探す。候補は { from, to }（from は文の中にある言葉、to は直したあとの言葉）。
// 手本にするのは、これまでの自分の日記だけ。すべてこの端末の中で調べ、文はどこにも送らない（見つけ方は typomodel.js）。
// 「無視する」を押した言葉は { id, word, core, updatedAt } で保存し、どの日記でも、どの端末でも、もう提案しない
import { makeModel, look, even, evenMap } from "./typomodel.js";
import { urlsIn } from "./links.js";

const OFF_KEY = "nikki-typo-off";
const MAX_TEXT = 1000; // これより長い文（貼り付けなど）は調べない
const MOST = 3;        // 一度に出す数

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
export function findTypos(text, entries) {
  if (!isOn() || text.length > MAX_TEXT) return [];
  catchUp(entries);
  if (!model) return [];
  corpus ??= entries.map((e) => even(e.text)).join("\n");
  const { t, from, to } = evenMap(text), taken = urlsIn(text), found = [];
  for (const { at, cut, put, u, kind } of look(model, t, corpus)) {
    const [left, right] = kind === "dropped" ? [0, 0] : around(u, at, at + put.length);
    const a = at - left, b = at + cut + right;
    const x = { from: from[a], to: to[b - 1] };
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

/** 直す前と後で違う所。前後の同じ文字を除いた [始まり, 終わり]（from の中での位置） */
function changedPart(from, to) {
  let a = 0, b = 0;
  while (a < from.length && a < to.length && from[a] === to[a]) a++;
  while (b < from.length - a && b < to.length - a && from.at(-1 - b) === to.at(-1 - b)) b++;
  return [a, from.length - b];
}

/** 「無視する」で覚える所。同じ言葉なら、続く言葉が違っても見分けられるように、直す所の前後2文字までにする */
export function coreOf({ from, to }) {
  const [a, b] = changedPart(from, to);
  return from.slice(Math.max(0, a - 2), b + 2);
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
