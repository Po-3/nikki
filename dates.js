// 日付は "2026-12-26" の文字列で持つ（時差で日がずれないよう、Date を保存しない）
export const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

const pad = (n) => String(n).padStart(2, "0");

export const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const fromKey = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export const todayKey = () => toKey(new Date());

export const toTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const nowTime = () => toTime(new Date());

export const addDays = (key, n) => {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
};

export const weekStart = (key) => addDays(key, -fromKey(key).getDay());

/** 年を付けない「12月3日(日)」 */
export const dayText = (key) => {
  const d = fromKey(key);
  return `${d.getMonth() + 1}月${d.getDate()}日(${WEEKDAYS[d.getDay()]})`;
};

/** 今年なら「12月3日(日)」、ほかの年なら「2025年12月3日(水)」 */
export const formatDate = (key) => {
  const year = fromKey(key).getFullYear();
  return (year === new Date().getFullYear() ? "" : `${year}年`) + dayText(key);
};

export const isDateKey = (s) =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && toKey(fromKey(s)) === s;

export const isTime = (s) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** 文の先頭に書いた時刻（「21:05到着」「AM1:19」「9時5分」）を "21:05" の形で返す。なければ null */
export const leadingTime = (text) => {
  const m = text.normalize("NFKC").trimStart().match(/^(AM|PM)?\s*(\d{1,2})(?::(\d{2})(?![\d:])|時(\d{1,2})分)/i);
  if (!m) return null;
  let h = Number(m[2]);
  if (m[1]) h = h % 12 + (m[1].toUpperCase() === "PM" ? 12 : 0);
  const time = `${pad(h)}:${pad(m[3] ?? m[4])}`;
  return isTime(time) ? time : null;
};

/** 欄に打った時刻（「1305」「905」「13:05」、時だけの「13」）を "13:05" の形で返す。読めなければ null */
export const typedTime = (text) => {
  const m = text.match(/^(\d{1,2}):(\d{2})$/) ?? text.match(/^(\d{1,2})(\d{2})$/) ?? text.match(/^(\d{1,2})()$/);
  const time = m && `${pad(m[1])}:${pad(m[2] || 0)}`;
  return isTime(time) ? time : null;
};

/** 初日を1として、何日目か */
export const dayNumber = (start, key) => {
  const utc = (k) => { const d = fromKey(k); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  return (utc(key) - utc(start)) / 86400000 + 1;
};

/* ---------- 祝日 ---------- */

const nthMonday = (y, m, n) => 1 + ((8 - new Date(y, m - 1, 1).getDay()) % 7) + (n - 1) * 7;
const equinox = (y, base) => Math.floor(base + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4)); // 1980〜2099年に使える式

/** その年の祝日 { 日付: 名前 }。2000年からの決まりで出す（法律が変わったら、ここを直す） */
function holidaysIn(y) {
  const out = {};
  const add = (m, d, name) => { out[`${y}-${pad(m)}-${pad(d)}`] = name; };
  add(1, 1, "元日");
  add(1, nthMonday(y, 1, 2), "成人の日");
  add(2, 11, "建国記念の日");
  if (y >= 2020) add(2, 23, "天皇誕生日");
  add(3, equinox(y, 20.8431), "春分の日");
  add(4, 29, y >= 2007 ? "昭和の日" : "みどりの日");
  if (y === 2019) add(5, 1, "即位の日");
  add(5, 3, "憲法記念日");
  if (y >= 2007) add(5, 4, "みどりの日");
  add(5, 5, "こどもの日");
  const games = { 2020: [23, 24, 10], 2021: [22, 23, 8] }[y]; // 東京オリンピックで動いた年の、海の日・スポーツの日・山の日
  add(7, games ? games[0] : y >= 2003 ? nthMonday(y, 7, 3) : 20, "海の日");
  if (y >= 2016) add(8, games ? games[2] : 11, "山の日");
  add(9, y >= 2003 ? nthMonday(y, 9, 3) : 15, "敬老の日");
  add(9, equinox(y, 23.2488), "秋分の日");
  if (games) add(7, games[1], "スポーツの日");
  else add(10, nthMonday(y, 10, 2), y >= 2020 ? "スポーツの日" : "体育の日");
  if (y === 2019) add(10, 22, "即位礼の日");
  add(11, 3, "文化の日");
  add(11, 23, "勤労感謝の日");
  if (y <= 2018) add(12, 23, "天皇誕生日");
  const named = Object.keys(out);
  for (const key of named) { // 日曜に重なったら、次の祝日でない日が休みになる
    if (fromKey(key).getDay()) continue;
    let next = addDays(key, 1);
    while (named.includes(next)) next = addDays(next, 1);
    out[next] = "振替休日";
  }
  for (const key of named) { // 祝日にはさまれた日も休みになる
    const between = addDays(key, 1);
    if (!out[between] && fromKey(between).getDay() && named.includes(addDays(key, 2))) out[between] = "国民の休日";
  }
  return out;
}

const holidayYears = new Map();
/** 祝日の名前。祝日でなければ undefined */
export function holidayOf(key) {
  const y = Number(key.slice(0, 4));
  if (y < 2000 || y > 2099) return undefined;
  if (!holidayYears.has(y)) holidayYears.set(y, holidaysIn(y));
  return holidayYears.get(y)[key];
}

/** 色分けに使う種類。日曜と祝日は "sun"、土曜は "sat"、ほかは "" */
export const dayKind = (key) => {
  const w = fromKey(key).getDay();
  return !w || holidayOf(key) ? "sun" : w === 6 ? "sat" : "";
};
