// 「ケーキ」「けーき」「ｹｰｷ」、「ABC」「abc」を同じものとして探す
export const normalize = (s) => s.normalize("NFKC").toLowerCase()
  .replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

/** 「みどり屋 川越店」を「みどり屋川越店」にする。「BIG ECHO」のような、英字どうしの間の空白は残す */
export const closeUp = (name) => name.replace(/(?<=[^\x00-\x7f])\s+|\s+(?=[^\x00-\x7f])/g, "");

/** 空白で区切った語をすべて含むか */
export const toWords = (query) => normalize(query).split(/\s+/).filter(Boolean);
export const matches = (text, words) => { const t = normalize(text); return words.every((w) => t.includes(w)); };

/** 「2025年」「12月25日」「2025年12月」「2025/12/25」「12/25」のような語なら、その日かどうかを答える関数を返す。日付でなければ null */
export function dateWord(w, now = new Date()) {
  const [thisYear, thisMonth] = [now.getFullYear(), now.getMonth()];
  const back = { 今年: 0, 去年: 1, 昨年: 1, 一昨年: 2, おととし: 2 }[w], months = { 今月: 0, 先月: 1 }[w];
  if (back !== undefined) return (key) => Number(key.slice(0, 4)) === thisYear - back;
  if (months !== undefined) { const d = new Date(thisYear, thisMonth - months, 1); return (key) => Number(key.slice(0, 4)) === d.getFullYear() && Number(key.slice(5, 7)) === d.getMonth() + 1; }
  w = w.replace(/\([日月火水木金土](?:曜日?)?\)$/, "").replace(/^(\d{4})\.(\d{1,2})(?:\.(\d{1,2}))?$/, (_, y, m, d) => [y, m, d].filter(Boolean).join("/")); // 「12月25日(木)」「2025.12.25」
  const m = /^(\d{4})年$/.exec(w) ?? /^(?:(\d{4})年)?(\d{1,2})月(?:(\d{1,2})日)?$/.exec(w) ?? /^(\d{4})[/-](\d{1,2})(?:[/-](\d{1,2}))?$/.exec(w) ?? /^()(\d{1,2})\/(\d{1,2})$/.exec(w);
  if (!m) return null;
  const [y, mo, d] = [m[1], m[2], m[3]].map((x) => (x ? Number(x) : null));
  if ((mo !== null && (mo < 1 || mo > 12)) || (d !== null && (d < 1 || d > 31))) return null;
  return (key) => {
    const [ky, km, kd] = key.split("-").map(Number);
    return (y === null || y === ky) && (mo === null || mo === km) && (d === null || d === kd);
  };
}

/** 正規化した文字列と、その各文字がもとの文字列のどこかの対応表 */
export function flatten(text) {
  let flat = "";
  const from = [], to = [];
  let at = 0;
  for (const ch of text) {
    for (const c of normalize(ch).split("")) { flat += c; from.push(at); to.push(at + ch.length); }
    at += ch.length;
  }
  return { flat, from, to };
}

/** 当たった所の、もとの文字列での範囲 [[from, to], ...]（重なりはまとめる） */
export function hitRanges(text, words) {
  const { flat, from, to } = flatten(text);
  const found = [];
  for (const w of words) {
    for (let i = flat.indexOf(w); i >= 0; i = flat.indexOf(w, i + w.length)) found.push([from[i], to[i + w.length - 1]]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const r of found) {
    const last = out.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push(r);
  }
  return out;
}
