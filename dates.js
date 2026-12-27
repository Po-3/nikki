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
