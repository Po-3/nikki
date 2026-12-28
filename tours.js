// まだまとめていない旅を、日記から見つける。始まりと終わりの見当をつけるだけで、保存も通信もしない。
// 写真が多いだけでは旅とみなさない。写真と、文に出てくる旅らしさ（移動・宿・観光・出発・書いた数）の両方がそろった日を旅の日とする。
// ふだんいる県の外の地名が続く日も、手がかりにする。ふだんいる県は決めておかず、日記から見分ける。
// 点数は、2026-12-28 に本人の日記（2025〜26年）と、作ってあるまとめを突き合わせて決めた
import { addDays, fromKey } from "./dates.js";
import { areasIn } from "./areas.js";

const HOME = /帰宅(?!ラッシュ|の時間|中|する|後)|ただいま(?!の)|(?:家|うち|自宅)に?(?:着いた|到着|戻っ)|家に帰っ/;
const DISTANCE = /[0-9.]+ ?(?:km|キロ)|走行距離|総距離/i;
const TIRED = /お疲れ|おつかれ|疲れた|つかれた/;
const TIDY = /片付け|荷物|洗濯|返却|洗車|給油|ガソリン/;
const STAY = /チェックイン|チェックアウト|ホテル|旅館|民宿|宿に|宿泊/;
const CHECK_IN = /チェックイン|ホテル|旅館|民宿|宿/;
const CHECK_OUT = /チェックアウト/;
const MOVE = /新幹線|飛行機|空港|高速|フェリー|特急|レンタカー|搭乗|(?<![A-Za-z])[SP]A(?![A-Za-z])|サービスエリア|パーキングエリア|道の駅|夜行/;
const SEE = /観光|温泉|神社|大社|[^お]寺|城|公園|美術館|博物館|水族館|動物園|展望|海岸|滝|マンホール|スタンプ|御朱印|お土産|おみやげ/;
const GO = /出発/;

const PHOTOS = 5;                    // 旅の日とみなす写真の数（1日の合計）
const LIKELY = -0.85, MAYBE = -1.73; // 旅らしさの点数。はじまりの日と、続きの日
const OVER = 2.8;                    // 旅の終わりらしさの点数
const FAR = 5, FAR_SHARE = 0.15;     // ほかの県の地名がある日記が、この数と割合を超えたら、書いた数が少なくても旅の日とみなす
const HOME_DAYS = 10;                // ふだんいる県を決めるのに要る日数

const facts = new WeakMap();
/** 日記1件から読み取ること。はじめに少しずつ済ませておけるように、分けてある */
export function readTour(e) {
  let f = facts.get(e);
  if (f) return f;
  const t = e.text.normalize("NFKC"), has = (re) => re.test(t);
  f = { home: has(HOME), move: has(MOVE), stay: has(STAY), checkIn: has(CHECK_IN), checkOut: has(CHECK_OUT), see: has(SEE), go: has(GO), photos: e.photos.length, prefs: [...new Set(areasIn(e.text).map((x) => x.pref))] };
  f.over = (f.home ? 2.9 : 0) + (has(DISTANCE) ? 1.8 : 0) + (has(TIRED) ? 1 : 0) + (has(TIDY) ? 0.9 : 0) - (f.move ? 0.9 : 0) - (f.photos ? 0.7 : 0);
  facts.set(e, f);
  return f;
}

/** ふだんいる県。いちばん多くの日に出てくる県とする。日記が少なくて決められなければ空 */
function homeOf(days) {
  const count = new Map();
  for (const list of days.values()) for (const pref of new Set(list.flatMap((e) => readTour(e).prefs))) count.set(pref, (count.get(pref) ?? 0) + 1);
  const [best] = [...count].sort((a, b) => b[1] - a[1]);
  return best?.[1] >= HOME_DAYS ? best[0] : "";
}

/** 1日分。list は時刻の順。home はふだんいる県。mark は「まだ旅の途中」を押したときの、いちばん後の日記 */
function dayOf(key, list, timeOf, home, mark) {
  const n = { stay: 0, move: 0, see: 0, go: 0 };
  let photos = 0, far = 0, away = false, end = null; // away は、今夜は宿に泊まるらしいこと。end は、旅の終わりらしい日記
  for (const e of list) {
    const f = readTour(e), time = timeOf(e);
    for (const k in n) if (f[k]) n[k]++;
    photos += f.photos;
    const other = home && f.prefs.some((p) => p !== home); // 旅のはじめは近所の地名も書くので、ふだんいる県があっても引かない
    if (other) far++;
    if (f.checkOut) away = false; else if (time >= "13:00" && f.checkIn) away = true;
    if (f.over + (time >= "17:00" ? 1.7 : 0) >= OVER && (f.home || time >= "15:00" || time < "04:00")) { end = e; away = false; }
    else if (end && (f.move || f.photos || f.stay || (other && !f.prefs.includes(home)))) end = null; // まだ続いていた
    if (e === mark) { end = null; away = true; }
  }
  const weekend = fromKey(key).getDay() % 6 === 0;
  const score = -13.07 + 0.35 * Math.log1p(n.stay) + 2.28 * Math.log1p(n.move) + 0.43 * Math.log1p(n.see) + 1.02 * Math.log1p(n.go) + 2.65 * Math.log1p(list.length) + (weekend ? 0.41 : 0);
  const abroad = far >= FAR && far >= list.length * FAR_SHARE && n.stay + n.move + n.see > 0;
  return { likely: photos >= PHOTOS && (score >= LIKELY || abroad), maybe: photos >= PHOTOS && (score >= MAYBE || abroad), away, end };
}

/**
 * 旅の提案 [{ start, end, startTime, endTime, at, last, from, trip }]。at は、終わったと分かった日。last は、その中のいちばん後の日記。
 * since から today までを見る。まとめ（trips）と重なる旅や、その続きの日の旅は、新しくは出さない。
 * 旅が終わる前に作ってあったまとめと、日記から見た期間が違うときだけ、trip にそのまとめを入れて出す。
 * 日記の tour は本人の返事で、"no" は「作らない」、日付は「その日に始まった旅は、この日記のときもまだ途中」
 */
export function findTours(entries, trips, { since, today, timeOf, inOrder }) {
  const days = new Map(), marks = [];
  for (const e of entries) {
    if (e.date < since || e.date > today) continue;
    if (days.has(e.date)) days.get(e.date).push(e); else days.set(e.date, [e]);
    if (e.tour && e.tour !== "no") marks.push(e);
  }
  for (const list of days.values()) list.sort(inOrder);
  marks.sort(inOrder);
  const home = homeOf(days);
  const found = [];
  let now = null;
  const close = (at) => { found.push({ ...now, at }); now = null; };
  for (let key = since; key <= today; key = addDays(key, 1)) {
    const list = days.get(key) ?? [];
    const mark = now && marks.findLast((e) => e.tour >= now.start && e.tour <= now.end && e.date >= key);
    const day = dayOf(key, list, timeOf, home, mark ?? marks.findLast((e) => e.date === key && e.tour === key));
    if (now) {
      const on = mark || now.away || day.likely || day.maybe;
      if (on) {
        if (list.length) { now.end = key; now.last = list.at(-1); now.over = day.end; }
        now.away = day.away || (mark && mark.date > key);
        if (day.end) close(key);
        continue;
      }
      if (key === today) break; // 今日がどんな日になるかは、まだ分からない
      close(addDays(key, 1));
    }
    if (day.likely) {
      now = { start: key, end: key, away: day.away, first: list[0], last: list.at(-1), over: day.end };
      if (day.end) close(key);
    }
  }
  const inside = (start, end) => { const list = []; for (let d = start; d <= end; d = addDays(d, 1)) list.push(...(days.get(d) ?? [])); return list; };
  const refused = (list) => list.some((e) => e.tour === "no");
  const quiet = (start, end) => inside(start, end).every((e) => { const f = readTour(e); return !f.move && !f.stay && !f.photos; });
  const later = (a, b) => (a > b ? a : b);
  const out = [], made = new Map(), mixed = new Set();
  for (const t of found) {
    if (t.at > today) continue;
    const near = trips.filter((x) => x.start <= t.end && addDays(x.end, 1) >= t.start);
    if (near.length > 1) for (const x of near) mixed.add(x);
    else if (near.length) made.set(near[0], [...(made.get(near[0]) ?? []), t]);
    else {
      const list = inside(t.start, t.end);
      if (!refused(list)) out.push({ start: t.start, end: t.end, at: t.at, last: t.last, from: t.start, list, startTime: timeOf(t.first), endTime: timeOf(t.over ?? t.last) });
    }
  }
  for (const [trip, parts] of made) {
    const first = parts[0], final = parts.at(-1), over = final.over ?? final.last;
    if (mixed.has(trip) || trip.updatedAt >= new Date(`${over.date}T${timeOf(over)}`).getTime()) continue; // 旅のあとで決めた期間は、本人が分かって決めたもの
    // 短くするのは、外れる日に移動も宿も写真も無いときだけ。予定より早く終わったかどうかは、予定の日が過ぎるまで待つ
    const start = first.start < trip.start || (first.start > trip.start && quiet(trip.start, addDays(first.start, -1))) ? first.start : trip.start;
    const early = final.end < trip.end && quiet(addDays(final.end, 1), trip.end);
    const end = final.end > trip.end || early ? final.end : trip.end;
    if (start === trip.start && end === trip.end) continue;
    const at = early ? later(final.at, addDays(trip.end, 1)) : final.at;
    const list = inside(start, end);
    if (at > today || refused(inside(start < trip.start ? start : trip.start, later(end, trip.end)))) continue;
    // 変わらないほうの時刻は、まとめに入れてあるものを残す
    out.push({ trip, start, end, at, last: final.last, from: final.start, list,
      startTime: start === trip.start ? trip.startTime ?? "" : timeOf(first.first), endTime: end === trip.end ? trip.endTime ?? "" : timeOf(over) });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
