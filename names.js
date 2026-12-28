// 駅・町・施設の名前の打ち間違いを、名前の一覧（names.txt）と見比べて探す。すべてこの端末の中で行い、文はどこにも送らない。
// names.txt は Wikidata（CC0）にある日本の駅・市区町村・施設・観光地の名前。2026-12-28 に作った。1行に1つ。
// 「高輪ゲートシティ駅」のように、一覧に無い名前で、よく似た名前が1つだけあるときに候補にする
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
const PLAIN = 7; // 「駅」「公園」などが付かない名前は、この長さから。短いものは、ふつうの言葉と似ていることが多い

export function makeNames(list) {
  const names = { known: new Set(), heads: new Map(), tails: new Map(), long: new Map(), longest: 0 };
  addNames(names, list);
  return names;
}
/** 名前を足す。mine は、自分でスポットに登録した名前 */
export function addNames(names, list, mine = false) {
  const { known, heads, tails, long } = names;
  const push = (map, key, x) => { const a = map.get(key); a ? a.push(x) : map.set(key, [x]); };
  for (const name of list) {
    const f = fold(name);
    if (known.has(f)) continue;
    known.add(f);
    names.longest = Math.max(names.longest, f.length);
    const core = f.replace(ENDS, "").length || f.length;
    if (f.length < 4 || core < 3) continue;
    const x = { f, name, core, mine, plain: core === f.length }, half = f.length >> 1;
    push(heads, f.slice(0, half), x);
    push(tails, f.slice(half), x);
    if (f.endsWith("駅") && core >= 6) push(long, f.slice(0, 4), x);
  }
}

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
export function findNames({ known, heads, tails, long, longest }, t, written) {
  const wrote = ({ name, core, mine }) => (mine ? 1 : 0) + (written(name) || (core >= 4 ? written(name.slice(0, core)) : 0));
  const f = fold(t), sure = [], hits = new Map();
  for (let i = 0; i < f.length; i++) for (let n = Math.min(longest, f.length - i); n >= 2; n--) if (known.has(f.slice(i, i + n))) { sure.push([i, i + n]); break; }
  // 違う所を含む、同じくらい長い正しい名前があれば、打ち間違いではない
  // 短い名前（「箱根湯元駅」の中の「湯元駅」など）のときは、直した名前を日記に書いたことがあれば候補に残す
  const right = (a, b, at, end, x) => sure.some(([p, q]) => (p <= a && q >= b) || (p <= at && q >= Math.max(end, at + 1) && q - p >= Math.min(3, b - a - 1) && !(q - p < (b - a) * 0.7 && wrote(x))));
  const add = (a, b, x, [cut, put, at], score) => {
    if (a < 0 || b > f.length || right(a, b, a + at, a + at + cut.length, x)) return;
    if (APART.test(cut) && APART.test(put) && !(x.f.endsWith("駅") && wrote(x))) return; // 書いたことのある駅なら「箱根湯元駅」も候補にする
    const key = `${a}-${b}`, old = hits.get(key) ?? [];
    if (!old.some((o) => o.x === x)) hits.set(key, [...old, { a, b, x, score, at: a + at, cut: cut.length, put: x.name.slice(at, at + put.length) }]);
  };
  const near = (a, b, x) => {
    const s = f.slice(a, b);
    if (x.f.at(-1) === "ー" && x.f.length >= 6 && s === x.f.slice(0, -1) && !/[ァ-ヴー]/.test(f[b] ?? "")) return add(a, b, x, ["", "ー", b - a], 1);
    if (s[0] !== x.f[0] || s.at(-1) !== x.f.at(-1)) return; // 端の文字が違うものは、ほかの言葉とくっついているだけのことが多い
    const d = one(s, x.f);
    if (!d) return;
    const kana = KANA.test(d[0] + d[1]);
    if (x.core >= (kana ? 3 : 4)) add(a, b, x, d, 1);
  };
  for (let i = 0; i < f.length; i++) for (let n = 2; n <= longest / 2 + 1 && i + n <= f.length; n++) {
    const s = f.slice(i, i + n);
    for (const x of heads.get(s) ?? []) for (const m of [0, -1, 1]) near(i, i + x.f.length + m, x);
    for (const x of tails.get(s) ?? []) for (const m of [0, -1, 1]) near(i + n - x.f.length - m, i + n, x);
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
  for (const group of hits.values()) {
    const { a, b } = group[0], typed = t.slice(a, b);
    if (typed.length < 4 || written(typed) > 2) continue; // 何度も書いている名前は、わざと書いているか、一覧に無いだけ
    let best = group.filter((h) => h.score === Math.max(...group.map((g) => g.score)));
    if (best.length > 1) best = best.map((h) => ({ ...h, n: wrote(h.x) })).filter((h) => h.n > 0).sort((p, q) => q.n - p.n);
    if (best.length > 1 && best[0].n < best[1].n * 3) continue; // どちらか決められない
    if (!best.length) continue;
    const { x } = best[0];
    if (x.plain && x.f.length < PLAIN && !(x.f.length >= 5 && wrote(x))) continue;
    out.push(best[0]);
  }
  return { sure, found: out.sort((p, q) => q.score - p.score || (q.b - q.a) - (p.b - p.a)) };
}
