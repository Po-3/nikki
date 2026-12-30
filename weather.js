// その日の天気。朝・昼・夜の移り変わりと、いちばん高い・低い気温を出す。
// - 数字は Open-Meteo（無料・キー不要・CC BY 4.0）。計算で求めた値なので、観測した値とは少し違うことがある
// - 外へ送るのは、市区町村の代表の地点（towns.txt）と月だけ。日記の文も、いまいる場所も送らない
// - 場所を選ぶまでは、どこにも問い合わせない。受け取った分は端末に残し、次からは電波がなくても出す
import * as db from "./db.js";
import { todayKey } from "./dates.js";
import { PREFS, areasIn } from "./areas.js";
import { normalize } from "./search.js";

const RECENT = "https://historical-forecast-api.open-meteo.com/v1/forecast"; // 細かい（日本は5km四方）が、古い分は無い
const PAST = "https://archive-api.open-meteo.com/v1/archive";
const RECENT_FROM = "2022-01";
const OLDEST = "1950-01";
export const SOURCE = "https://open-meteo.com/";

/* ---------- 市区町村 ---------- */

let towns = null;           // 番号 → { code, name, base, pref, city, lat, lon }
let opening = null;
const SPECIAL = { 13: "13104", 35: "35203", 40: "40130" }; // 県庁のある所が、その県の最初の番号でない県
/** 表を読む。電波がなくても読めるように、アプリと一緒に端末へ入れてある */
export const openTowns = () => opening ??= (async () => {
  const res = await fetch("./towns.txt");
  if (!res.ok) throw new Error("towns " + res.status);
  const list = new Map();
  let city = "";
  for (const line of (await res.text()).trim().split("\n")) {
    const [code, name, lat, lon, kana] = line.split("|");
    if (name.endsWith("市")) city = name;
    const ward = name.endsWith("区") && !code.startsWith("13"); // 横浜市の中区など。番号は市のすぐあとに並ぶ
    list.set(code, { code, name, base: name.slice(0, -1), pref: PREFS[Number(code.slice(0, 2)) - 1], city: ward ? city : "", lat, lon, kana });
  }
  towns = list;
})().catch((e) => { opening = null; throw e; });
export const townOf = (code) => towns?.get(code) ?? null;
const capital = (pref) => {
  const n = String(PREFS.indexOf(pref) + 1).padStart(2, "0");
  return townOf(SPECIAL[Number(n)]) ?? townOf(n + "100") ?? townOf(n + "201");
};

/** 名前の一部から探す。「横浜市中区」「神奈川 鎌倉」「まつもと」でもよい */
export function findTowns(word) {
  const words = normalize(word).split(/\s+/).filter(Boolean);
  if (!towns || !words.length) return [];
  const last = words.at(-1), starts = (t) => normalize(t.name).startsWith(last) || normalize(t.kana).startsWith(last);
  const same = (t) => normalize(t.base) === last || normalize(t.kana).replace(/(?:し|く|まち|ちょう|むら|そん)$/, "") === last;
  const rank = (t) => (same(t) ? 0 : starts(t) ? 1 : 2) + (t.city ? 0.5 : 0);
  return [...towns.values()].filter((t) => words.every((w) => normalize(`${t.pref}${t.city}${t.name}\n${t.kana}`).includes(w))).sort((a, b) => rank(a) - rank(b)).slice(0, 40);
}

/* ---------- 旅先の見当 ---------- */

const NOT_THERE = "(?!県|線|道|経由|さん(?!ぽ)|ちゃん|くん|君|氏|先生|様|家|屋|戦|対|産|牛|茶|弁|風|そば|うどん|ラーメン|行き|方面)";
const AFTER = "(?:市|区|町|村|駅|港|空港|温泉|城|高原|IC|インター|SA|PA)";
const finders = new Map(); // 県 → その県の市町村の名前を見つける決まり
function finder(pref) {
  if (!finders.has(pref)) {
    const names = new Map();
    for (const t of towns.values()) {
      if (t.pref !== pref || t.city) continue; // 「中央区」「西区」は、どの市のことか決められない
      names.set(t.name, t);
      // 市は「松本」だけでもよい。町と村・1文字の名前は、ふつうのことばと紛らわしいので「駅」などが続くときだけ
      if (!names.has(t.base)) names.set(t.base, t);
    }
    const bare = [...names].filter(([n, t]) => n === t.base && n.length > 1 && t.name.endsWith("市")).map(([n]) => n);
    const long = (list) => list.sort((a, b) => b.length - a.length).join("|");
    finders.set(pref, { names, find: new RegExp(`(${long([...names.keys()])})(?<=[市区町村])|(${long([...names].filter(([n, t]) => n === t.base).map(([n]) => n))})(?=${AFTER})|(${long(bare) || "(?!)"})${NOT_THERE}`, "gu") });
  }
  return finders.get(pref);
}
/** 文に出てくる、その県の市町村 [{ town, at }] */
const townsIn = (pref, text) => {
  const { names, find } = finder(pref);
  return [...text.normalize("NFKC").matchAll(find)].map((m) => ({ town: names.get(m[1] ?? m[2] ?? m[3]), at: m.index })).filter((x) => x.town);
};
let cities = null;
/** まとめの名前に、全国に1つしかない市の名前があれば、その県 */
function cityNamed(title) {
  cities ??= Map.groupBy([...towns.values()].filter((t) => t.name.endsWith("市") && t.base.length > 1), (t) => t.base);
  const find = new RegExp(`(${[...cities.keys()].sort((a, b) => b.length - a.length).join("|")})${NOT_THERE}`, "gu");
  return [...title.normalize("NFKC").matchAll(find)].map((m) => cities.get(m[1])).filter((l) => l.length === 1).map(([t]) => t.pref);
}
const most = (list) => {
  const n = new Map();
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].reduce((best, x) => (!best || x[1] >= best[1] ? x : best), null)?.[0] ?? null; // 同じ数なら、あとに出てきたほう
};

/**
 * まとめの1日ごとの行き先 [町 か null]。日記とまとめの名前に出てくる地名から、この端末の中で見当をつける。
 * days は1日ごとの文（日記をつなげたもの）。home の県は、出発や帰りの駅で出てくるだけのことが多いので、ほかに手がかりがあれば使わない
 */
export function guessTowns(title, days, home) {
  if (!towns) return days.map(() => null);
  const inTitle = areasIn(title).map((x) => x.pref);
  if (!inTitle.length) inTitle.push(...cityNamed(title)); // 「日光」「飛騨」のように、町の名前だけのとき
  const all = [...inTitle, ...days.flatMap((t) => areasIn(t).map((x) => x.pref))];
  const away = (list) => { const far = list.filter((p) => p !== home?.pref); return far.length || inTitle.includes(home?.pref) ? (far.length ? far : list) : []; };
  const whole = most(away(inTitle)) ?? most(away(all));
  const out = days.map((text) => {
    const pref = most(away([...areasIn(text).map((x) => x.pref), ...inTitle])) ?? whole;
    if (!pref) return null;
    const town = most(townsIn(pref, text).map((x) => x.town));
    return town ? { town } : { pref, town: null };
  });
  const named = whole && most(townsIn(whole, title).map((x) => x.town));
  // 書いていない日は、前の日の町、まとめの名前の町、次の日の町、県庁のある町の順に当てる
  return out.map((x, i) => {
    if (!x) return null;
    if (x.town) return x.town;
    const near = (list) => list.find((y) => y?.town?.pref === x.pref)?.town;
    return near(out.slice(0, i).reverse()) ?? (named?.pref === x.pref ? named : null) ?? near(out.slice(i + 1)) ?? capital(x.pref);
  });
}
/** 選び直すときに、先に並べる町。文に出てくる順 */
export function townsNamed(texts, prefs) {
  const seen = new Set();
  for (const text of texts) for (const pref of prefs.length ? prefs : new Set(areasIn(text).map((x) => x.pref))) for (const { town } of townsIn(pref, text)) seen.add(town);
  return [...seen];
}

/* ---------- 受け取る ---------- */

const HOURS = [[6, 10], [11, 16], [17, 23]]; // 朝・昼・夜
const kind = (c) => (c <= 1 ? 0 : c === 2 ? 1 : c <= 48 ? 2 : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 4 : 3);
/** 1日24時間分を [朝, 昼, 夜, 最高, 最低] に。0 晴れ・1 晴れときどきくもり・2 くもり・3 雨・4 雪 */
export function sumUp(codes, temps) {
  const parts = HOURS.map(([from, to]) => {
    const list = codes.slice(from, to + 1).filter((c) => c != null);
    if (!list.length) return null;
    const kinds = list.map(kind), wet = kinds.filter((k) => k > 2);
    const drops = list.reduce((n, c) => n + (kind(c) > 2 ? (c === 51 ? 0.5 : 1) : 0), 0); // ごく弱い霧雨は、半分に数える
    if (drops >= Math.max(1.5, list.length * 0.3)) return wet.filter((k) => k === 4).length * 2 >= wet.length ? 4 : 3;
    const sky = kinds.reduce((n, k) => n + Math.min(k, 2), 0) / kinds.length;
    return sky < 0.6 ? 0 : sky < 1.4 ? 1 : 2;
  });
  const known = temps.filter((t) => t != null);
  return known.length ? [...parts, Math.round(Math.max(...known)) || 0, Math.round(Math.min(...known)) || 0] : null;
}

const months = new Map(); // 「番号:月」→ { id, at, days: { 日付: [朝, 昼, 夜, 最高, 最低] } }
const asking = new Map();
const failed = new Map(); // 受け取れなかったとき。1分は聞き直さない
const HOUR = 3600000;
const lastDay = (month) => { const [y, m] = month.split("-").map(Number); return `${month}-${new Date(y, m, 0).getDate()}`; };
/** その日が終わって6時間たってから受け取った分は、もう変わらない。きょうの分は1時間ごとに受け取り直す */
const settled = (rec, day) => { const [y, m, d] = day.split("-").map(Number); return rec.at > new Date(y, m - 1, d + 1, 6).getTime(); };
const fine = (rec, day) => !!rec && (settled(rec, day) || Date.now() - rec.at < HOUR);

async function ask(town, month) {
  const today = todayKey(), end = lastDay(month) < today ? lastDay(month) : today;
  const q = new URLSearchParams({ latitude: town.lat, longitude: town.lon, start_date: `${month}-01`, end_date: end, hourly: "weather_code,temperature_2m", timezone: "Asia/Tokyo" });
  const res = await fetch(`${month >= RECENT_FROM ? RECENT : PAST}?${q}`, { signal: AbortSignal.timeout(15000), referrerPolicy: "no-referrer", credentials: "omit" });
  if (!res.ok) throw new Error("weather " + res.status);
  const { hourly } = await res.json(), now = new Date(), days = {};
  for (let i = 0; i < hourly.time.length; i += 24) {
    const day = hourly.time[i].slice(0, 10);
    const upTo = day === today ? now.getHours() + 1 : 24; // きょうは、いままでの分だけ（これからの予報は出さない）
    const sum = sumUp(hourly.weather_code.slice(i, i + upTo), hourly.temperature_2m.slice(i, i + upTo));
    if (sum) days[day] = sum;
  }
  const rec = { id: `${town.code}:${month}`, at: Date.now(), days };
  await db.keepWeather(rec).catch(console.error); // 残せなくても、出すことはできる
  return rec;
}
/** その日の天気。まだ無い日・受け取れないときは null */
export async function weatherOn(town, day) {
  const month = day.slice(0, 7), id = `${town.code}:${month}`;
  if (day > todayKey() || month < OLDEST) return null;
  if (!months.has(id)) { const kept = await db.get("weather", id).catch(() => null); if (kept && !months.has(id)) months.set(id, kept); }
  if (!fine(months.get(id), day) && !(Date.now() - failed.get(id) < 60000)) {
    try {
      if (!asking.has(id)) asking.set(id, ask(town, month).finally(() => asking.delete(id)));
      months.set(id, await asking.get(id));
    } catch (e) { failed.set(id, Date.now()); console.warn("天気を受け取れませんでした", e); }
  }
  return months.get(id)?.days[day] ?? null;
}
/** もう受け取ってあれば、待たずに返す */
export const weatherNow = (town, day) => { const rec = months.get(`${town.code}:${day.slice(0, 7)}`); return fine(rec, day) ? rec.days[day] ?? null : undefined; };

/* ---------- 見せる ---------- */

const PARTS = ["朝", "昼", "夜"];
const NAMES = ["sun", "part", "cloud", "rain", "snow"];
const WORDS = ["晴れ", "晴れときどきくもり", "くもり", "雨", "雪"];
const SHAPES = {
  sun: '<circle cx="12" cy="12" r="4.3"/><path d="M12 2.800v2.400M12 18.800v2.400M2.800 12h2.400M18.800 12h2.400M5.500 5.500l1.700 1.700M16.800 16.800l1.700 1.700M18.500 5.500l-1.700 1.700M7.200 16.800l-1.700 1.700"/>',
  part: '<path d="M8.200 8.600a4 4 0 1 1 6.900 1.300M9.300 2.600v1.600M3.900 5.400l1.200 1.100M2.800 11.200h1.600M15 5.200l1.100-1.200"/><path d="M8.500 20.200h8.200a3.700 3.700 0 0 0 .3-7.400 5 5 0 0 0-9.500 1.200 3.200 3.200 0 0 0 1 6.200z"/>',
  cloud: '<path d="M7.200 18.500h9.600a4.200 4.200 0 0 0 .4-8.400 5.800 5.800 0 0 0-11 1.500 3.500 3.500 0 0 0 1 6.900z"/>',
  rain: '<path d="M7.200 14.500h9.600a4 4 0 0 0 .4-8 5.600 5.600 0 0 0-10.800 1.400 3.400 3.400 0 0 0 .8 6.600zM8.500 17.500l-1 3M12.500 17.500l-1 3M16.500 17.500l-1 3"/>',
  snow: '<path d="M7.200 14.500h9.600a4 4 0 0 0 .4-8 5.600 5.600 0 0 0-10.800 1.400 3.400 3.400 0 0 0 .8 6.600z"/><path d="M8 18.200v.01M12 18.200v.01M16 18.200v.01M10 21v.01M14 21v.01" stroke-width="2.600"/>',
};
const el = (tag, name, text) => { const x = document.createElement(tag); if (name) x.className = name; if (text != null) x.textContent = text; return x; };

function fill(row, name, w) {
  const parts = el("span", "parts"), heat = el("span", "heat");
  row.classList.toggle("none", w === null);
  row.replaceChildren(el("span", "where", name), parts, heat);
  if (w === undefined) return row.setAttribute("aria-label", `${name}の天気を調べています`);
  if (!w) { heat.textContent = "いまは出せません"; return row.setAttribute("aria-label", `${name}の天気は、いまは出せません`); }
  PARTS.forEach((t, i) => {
    if (w[i] == null) return;
    const s = el("span", NAMES[w[i]], t);
    s.insertAdjacentHTML("beforeend", `<svg viewBox="0 0 24 24" aria-hidden="true">${SHAPES[NAMES[w[i]]]}</svg>`);
    parts.append(s);
  });
  heat.append(el("b", "", `${w[3]}°`), " / ", `${w[4]}°`);
  row.setAttribute("aria-label", `${name}の天気 ${PARTS.map((t, i) => (w[i] == null ? "" : `${t}${WORDS[w[i]]}`)).filter(Boolean).join("、")} 最高${w[3]}度 最低${w[4]}度。押すと場所を変えられます`);
}
/** 天気の行。places は [{ town, pick: 押したとき }]。先に行の高さだけ取り、受け取ったら入れる（あとから下がずれないように） */
export function weatherBox(day, places) {
  const box = el("div", "weather");
  for (const { town, pick } of places) {
    const row = el("button");
    row.type = "button";
    row.addEventListener("click", pick);
    const now = weatherNow(town, day);
    fill(row, town.name, now);
    if (now === undefined) weatherOn(town, day).then((w) => fill(row, town.name, w));
    box.append(row);
  }
  return box;
}
