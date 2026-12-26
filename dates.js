// 日付は "2026-12-26" の文字列で持つ（時差で日がずれないよう、Date を保存しない）
export const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

const pad = (n) => String(n).padStart(2, "0");

export const toKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const fromKey = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export const todayKey = () => toKey(new Date());

export const nowTime = () => {
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const addDays = (key, n) => {
  const d = fromKey(key);
  d.setDate(d.getDate() + n);
  return toKey(d);
};

export const weekStart = (key) => addDays(key, -fromKey(key).getDay());

/** 今年なら「12月3日(日)」、ほかの年なら「2025年12月3日(水)」 */
export const formatDate = (key) => {
  const d = fromKey(key);
  const year = d.getFullYear() === new Date().getFullYear() ? "" : `${d.getFullYear()}年`;
  return `${year}${d.getMonth() + 1}月${d.getDate()}日(${WEEKDAYS[d.getDay()]})`;
};

export const isDateKey = (s) =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && toKey(fromKey(s)) === s;

export const isTime = (s) => typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** 初日を1として、何日目か */
export const dayNumber = (start, key) => {
  const utc = (k) => { const d = fromKey(k); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };
  return (utc(key) - utc(start)) / 86400000 + 1;
};
