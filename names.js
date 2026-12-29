// 駅・町・施設の名前の打ち間違いを、名前の一覧（names.txt）と見比べて探す。すべてこの端末の中で行い、文はどこにも送らない。
// names.txt は Wikidata（CC0）にある日本の駅・市区町村・施設・観光地の名前。2026-12-28 に作った。1行に1つ。
// yomi.txt（同じ読みの漢字の組）と kana.txt（カタカナ語）は、IPADIC から作った（vendor/ipadic-NOTICE.txt）。
// 「高輪ゲートシティ駅」のように、一覧に無い名前で、よく似た名前が1つだけあるときに候補にする
import { isNearKana, even } from "./typomodel.js";

const HAN = /[\p{sc=Han}々〆]/u;
const SAME = { 龍: "竜", 澤: "沢", 濱: "浜", 邊: "辺", 邉: "辺", 齋: "斎", 齊: "斎", 斉: "斎", 櫻: "桜", 國: "国", 廣: "広", 髙: "高", 﨑: "崎", 舘: "館", 嶽: "岳", 瀧: "滝", 藏: "蔵", 寳: "宝", 寶: "宝", 縣: "県" };
const BETWEEN = { ヶ: "ヶ", ケ: "ヶ", が: "ヶ", ガ: "ヶ", ヵ: "ヶ", か: "ヶ", ノ: "の", の: "の", 之: "の", 乃: "の", ツ: "つ", つ: "つ", ッ: "つ", っ: "つ" };
/** 「霞ヶ関・霞が関」「御茶ノ水・お茶の水」のような書き方の違いをそろえる。長さは変えない */
export function fold(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (BETWEEN[c] && HAN.test(s[i - 1] ?? "") && HAN.test(s[i + 1] ?? "")) out += BETWEEN[c];
    else if (c === "お" && HAN.test(s[i + 1] ?? "")) out += "御";
    else out += SAME[c] ?? c.toLowerCase();
  }
  return out;
}

// 名前の終わりによく付く言葉。ここが同じでも、似ている証拠にはしない
const ENDS = /(?:道の駅|駅|神社|大社|神宮|八幡宮|天満宮|寺|院|城|温泉|公園|庭園|動物園|植物園|水族館|美術館|博物館|科学館|資料館|記念館|図書館|文学館|会館|空港|ホテル|旅館|タワー|ビル|モール|プラザ|センター|スタジアム|アリーナ|ホール|球場|競技場|体育館|大橋|橋|ダム|湖|滝|山|岳|島|岬|海岸|海水浴場|市|区|町|村|店)$/;
const APART = /^[東西南北上中下前後左右内外本新旧元大小奥表裏一二三四五六七八九十百千0-9０-９a-z第号・ 　=＝\-－—のノヶケがつツ]*$/i; // ここだけ違うのは、別の場所か、書き方の違い
const KANA = /[ぁ-んァ-ヴー]/;
/** 「鶴が岡八幡宮」（正しくは鶴岡八幡宮）、「自由丘駅」（自由が丘駅）のように、読みの「が・つ・の」を書いた・抜かしただけの違い。「上野の公園」のような「の」の書き足しは、ふつうの文なので除く */
const isLink = (cut, put) => (!cut && /^[ヶつの]$/.test(put)) || (!put && /^[ヶつ]$/.test(cut));
const PLAIN = 7; // 「駅」「公園」などが付かない名前は、この長さから。短いものは、ふつうの言葉と似ていることが多い

export function makeNames(list, { yomi = [], kana = [] } = {}) {
  const names = { known: new Map(), heads: new Map(), tails: new Map(), long: new Map(), longest: 0, same: new Map() };
  addNames(names, list);
  addNames(names, kana, { word: true });
  for (const group of yomi) for (const c of group) { // 同じ読みの漢字
    const all = names.same.get(c) ?? new Set();
    for (const x of group) if (x !== c) all.add(x);
    names.same.set(c, all);
  }
  return names;
}
/** 名前を足す。mine は自分でスポットに登録した名前、word は名前ではないカタカナ語 */
export function addNames(names, list, { mine = false, word = false } = {}) {
  const { known, heads, tails, long } = names;
  const push = (map, key, x) => { const a = map.get(key); a ? a.push(x) : map.set(key, [x]); };
  for (const listed of list) {
    const name = even(listed), f = fold(name); // 比べる文と同じ形に、全角・半角と空白をそろえる
    if (known.has(f)) continue;
    names.longest = Math.max(names.longest, f.length);
    const core = (!word && f.replace(ENDS, "").length) || f.length;
    const x = { f, name, core, mine, word, plain: core === f.length }, half = f.length >> 1;
    known.set(f, x);
    if (f.length < 4 || core < 2) continue;
    push(heads, f.slice(0, half), x);
    push(tails, f.slice(half), x);
    if (f.endsWith("駅") && core >= 6) push(long, f.slice(0, 4), x);
  }
}

/** カタカナ語の、打ち間違いらしい1文字の違いか。別の言葉のことも多いので、起きやすいものだけ */
function isSlip([cut, put, at], length) {
  if (cut.length === 2) return length >= 5;                      // となりどうしの入れ替わり
  if (!put) return /[ーッ]/.test(cut) || (length >= 7 && at > 0 && at < length); // 余り。前や後ろに1文字付いただけなら、別の言葉
  if (!cut) return /[ーッン]/.test(put) || length >= 6;           // 抜け
  return length >= 5 && (isNearKana(cut, put) || LOOKS.some((x) => x.includes(cut) && x.includes(put)));
}
const LOOKS = ["ニ二", "カ力", "ロ口", "エ工", "タ夕", "ハ八", "ト卜", "ー一", "ソン", "シツ"]; // 形が似ている字

/** a と b が1文字だけ違うか（1文字の違い・抜け・余り、となりどうしの入れ替わり）。違う所 [消す, 入れる, 位置] を返す */
function one(a, b) {
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  while (j < a.length - i && j < b.length - i && a.at(-1 - j) === b.at(-1 - j)) j++;
  const cut = a.slice(i, a.length - j), put = b.slice(i, b.length - j);
  if (Math.max(cut.length, put.length) === 1) return [cut, put, i];
  return cut.length === 2 && put === cut[1] + cut[0] ? [cut, put, i] : null;
}

/**
 * t の中の、名前の打ち間違いらしい所 found [{ at, cut, put, a, b }] を確からしい順に返す。a から b の手前までが、間違えた名前の全体。
 * sure は、一覧にある正しい名前の所 [始まり, 終わり]。written(s) は、その言葉をこれまでの日記に書いた回数
 */
export function findNames({ known, heads, tails, long, longest, same }, t, written) {
  const wrote = ({ name, core, mine }) => (mine ? 1 : 0) + (written(name) || (core >= 4 ? written(name.slice(0, core)) : 0));
  const f = fold(t), sure = [], hits = new Map();
  for (let i = 0; i < f.length; i++) for (let n = Math.min(longest, f.length - i); n >= 2; n--) if (known.has(f.slice(i, i + n))) { sure.push([i, i + n]); break; }
  // 違う所を含む、同じくらい長い正しい名前があれば、打ち間違いではない
  // 短い名前（「箱根湯元駅」の中の「湯元駅」など）のときは、直した名前を日記に書いたことがあれば候補に残す
  const right = (a, b, at, end, x) => sure.some(([p, q]) => (p <= a && q >= b) || (p <= at && q >= Math.max(end, at + 1) && q - p >= Math.min(3, b - a - 1) && !(q - p < (b - a) * 0.7 && wrote(x))));
  const add = (a, b, x, [cut, put, at], score, sound = false) => {
    if (a < 0 || b > f.length) return;
    if (!(cut + put).trim()) return void sure.push([a, b]); // 空白の有無だけの違いは、正しい名前とみなす
    if (sound ? sure.some(([p, q]) => p <= a + at && q > a + at && q - p >= (b - a) * 0.7) : right(a, b, a + at, a + at + cut.length, x)) return;
    if (/^[のがにでとはをもへ]$/.test(t.slice(a + at, a + at + cut.length)) && !isLink(cut, put)) return; // 「東京の駅」のような、ふつうの文
    if (!sound && APART.test(cut) && APART.test(put) && !isLink(cut, put) && !(x.f.endsWith("駅") && wrote(x))) return; // 書いたことのある駅なら「箱根湯元駅」も候補にする
    const key = `${a}-${b}`, old = hits.get(key) ?? [];
    if (!old.some((o) => o.x === x)) hits.set(key, [...old, { a, b, x, score, sound, at: a + at, cut: cut.length, put: x.name.slice(at, at + put.length) }]);
  };
  const near = (a, b, x) => {
    const s = f.slice(a, b);
    if (x.word) { // カタカナ語は、続いている所の全体で比べる
      const d = one(s, x.f);
      if (d && !/[ァ-ヴー]/.test((f[a - 1] ?? "") + (f[b] ?? "")) && !(HAN.test(s.at(-1)) && HAN.test(f[b] ?? "")) && isSlip(d, x.f.length)) add(a, b, x, d, 1);
      return;
    }
    if (x.f.at(-1) === "ー" && x.f.length >= 6 && s === x.f.slice(0, -1) && !/[ァ-ヴー]/.test(f[b] ?? "")) return add(a, b, x, ["", "ー", b - a], 1);
    if (s[0] !== x.f[0] || s.at(-1) !== x.f.at(-1)) return; // 端の文字が違うものは、ほかの言葉とくっついているだけのことが多い
    const d = one(s, x.f);
    if (!d) return;
    const kana = KANA.test(d[0] + d[1]);
    // ほかの文字が全部同じなら、短い名前でもよい。「八幡宮」「美術館」などの中の間違いも、頭が同じなら同じ場所とみなす
    if (isLink(d[0], d[1]) || (d[2] >= x.core && x.f.length - x.core >= 3) || x.core >= (kana ? 3 : 4)) add(a, b, x, d, 1);
  };
  for (let i = 0; i < f.length; i++) for (let n = 2; n <= longest / 2 + 1 && i + n <= f.length; n++) {
    const s = f.slice(i, i + n);
    for (const x of heads.get(s) ?? []) for (const m of [0, -1, 1]) near(i, i + x.f.length + m, x);
    for (const x of tails.get(s) ?? []) for (const m of [0, -1, 1]) near(i + n - x.f.length - m, i + n, x);
  }
  // 「吉祥時駅」「金閣時」「箱根湯元駅」のような、同じ読みの漢字の取り違え。読みが同じことが証拠になるので、短い名前でもよい
  for (let at = 0; at < f.length; at++) if (same.has(f[at]) && !sure.some(([p, q]) => p <= at && q > at && q - p >= 4)) for (const c of same.get(f[at])) for (let i = Math.max(0, at - 7); i <= at; i++) for (let n = Math.max(3, at - i + 1); n <= 8 && i + n <= f.length; n++) {
    const x = known.get(f.slice(i, at) + c + f.slice(at + 1, i + n));
    if (!x || x.core < 2 || (at === i && HAN.test(f[i - 1] ?? "")) || (at === i + n - 1 && HAN.test(f[i + n] ?? ""))) continue; // 「東京液晶」の「東京液」など
    add(i, i + n, x, [f[at], c, at - i], 1, true);
  }
  // 「高輪ゲートシティ駅」。駅は一覧にほぼ全部あるので、一覧に無い長い名前なら、何文字か違っていても頭が同じ駅を候補にする
  for (let i = 0; i + 4 < f.length; i++) for (const x of long.get(f.slice(i, i + 4)) ?? []) {
    const end = f.indexOf("駅", i) + 1;
    if (!end || Math.abs(end - i - x.f.length) > 3) continue;
    const s = f.slice(i, end);
    if (/[\n、。！？!?「」()\s]/.test(s) || known.has(s)) continue;
    let p = 0, q = 0;
    while (p < s.length && p < x.f.length && s[p] === x.f[p]) p++;
    while (q < s.length - p && q < x.f.length - p && s.at(-1 - q) === x.f.at(-1 - q)) q++;
    const cut = s.slice(p, s.length - q), put = x.f.slice(p, x.f.length - q);
    if (Math.max(cut.length, put.length) <= 4 && p + q >= x.f.length * 0.6 && p >= 4) add(i, end, x, [cut, put, p], 0);
  }
  const out = [];
  /** その書き方のまま書いた回数。「コーヒ」を数えるとき、「コーヒー」の中の「コーヒ」は数えない */
  const typedCount = (typed, group) => written(typed) - Math.max(0, ...group.map(({ x }) => (x.word && x.name.includes(typed) ? written(x.name) : 0)));
  for (const group of hits.values()) {
    const { a, b } = group[0], typed = t.slice(a, b);
    if (typed.length < (group.some((h) => h.sound || h.x.word) ? 3 : 4) || typedCount(typed, group) > 2) continue; // 何度も書いている名前は、わざと書いているか、一覧に無いだけ
    let best = group.filter((h) => h.score === Math.max(...group.map((g) => g.score)));
    if (best.length > 1) best = best.map((h) => ({ ...h, n: wrote(h.x) })).filter((h) => h.n > 0).sort((p, q) => q.n - p.n);
    if (best.length > 1 && best[0].n < best[1].n * 3) continue; // どちらか決められない
    if (!best.length) continue;
    const { x } = best[0];
    if (x.word && x.f.length < 5 && !wrote(x)) continue; // 短いカタカナ語は、書いたことがあるものだけ
    if (x.plain && !x.word && x.f.length < (best[0].sound ? 4 : PLAIN) && !(x.f.length >= (best[0].sound ? 3 : 5) && wrote(x))) continue;
    out.push(best[0]);
  }
  return { sure, found: out.sort((p, q) => q.score - p.score || (q.b - q.a) - (p.b - p.a)) };
}
