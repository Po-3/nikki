import * as db from "./db.js";
import { hasSynced, fetchFull, recheckCloud } from "./sync.js";
import { readMoney, GENRES } from "./money.js";
import { readPoop, readAmount, sayDay, AMOUNTS, POOP } from "./poop.js";
import { startSyncUi, renderSync } from "./syncui.js";
import { state as syncState, unsent as findUnsent } from "./sync.js";
import { groupByTaken, minutesOf, NEAR, isTaken, addPhoto, ownCover, thumbImage, sweep, arrived, imageType, markSeen } from "./photos.js";
import { startStorageUi, refreshStorage, openStorage, driveChanged } from "./storageui.js";
import { guard, keepKeyboard } from "./rescue.js";
import * as typoCheck from "./typos.js";
import { toWords, matches, hitRanges, dateWord, normalize } from "./search.js";
import { setIndex, findAuto, findByName, readPlaces, spotsIn, bySpot, mentions, visitsTo, cameBack, takeTags, tagAt, MIN_NAME } from "./spots.js";
import { isChain } from "./places.js";
import { locate, findNearby, farText, REACH } from "./nearby.js";
import { open as openPlaces } from "./branches.js";
import { urlsIn, brief, ownWords, aboutLink, movieImage, movieTitle } from "./links.js";
import { openTowns, townOf, findTowns, guessTowns, townsNamed, weatherBox, SOURCE as WEATHER_SOURCE } from "./weather.js";
import { PREFS, prefWord, areasIn, guessPref, isLodging, lodgingWord } from "./areas.js";
import { photoZoom, pullToClose, floatGrip, pinchSteps, sideTurn } from "./zoom.js";
import { onHold } from "./hold.js";
import { shorten, weight } from "./topic.js";
import { gist, gistOfDay, learnMemo } from "./gist.js";
import { findTours, readTour } from "./tours.js";
import { makeZip, readZip } from "./zip.js";
import { WEEKDAYS, toKey, toTime, fromKey, todayKey, nowTime, addDays, weekStart, formatDate, dayNumber, dayText, dayKind, holidayOf, isDateKey, isTime, leadingTime, typedTime } from "./dates.js";

const $ = (id) => document.getElementById(id);
const DRAFT_KEY = "nikki-draft";
const DRAFT_PHOTOS_KEY = "nikki-draft-photos";
const DRAFT_WHEN_KEY = "nikki-draft-when";
const DRAFT_STAR_KEY = "nikki-draft-star";
const DRAFT_LOST_KEY = "nikki-draft-lost";
const EDIT_KEY = "nikki-edit";

let entries = [];          // すべての日記 { id, date, time, text, photos: [{ id, w, h, inside, face: カレンダーに出す写真, taken: 撮った日時「2026-12-27 11:22」 }], star: お気に入り, fixes: [{ from, to, kept }], createdAt, updatedAt }
let trips = [];            // まとめ { id, title, start, end, cover: 表紙に選んだ写真の id, coverPhoto: それがカメラロールから選んだ写真なら { id, w, h }, updatedAt }。日記とは日付だけでつながる
let spots = [];            // 場所の名前。登録したものと、日記から自動で見つけたもの（形は spots.js を参照）
let savedSpots = [];       // そのうち保存してあるもの。「場所ではない」としたものも入っている
let skips = [];            // 打ち間違いの提案で「無視する」を押した言葉 { id, word: 見せる言葉, core: 見分けるための前後2文字までの所, updatedAt }
let topics = [];           // 本日のトピック { id: 日付, text, updatedAt, auto, later }。1日に1つ。書いていない日は無い
                           // text が空のものは「トピックなしと決めた日」。auto は AI が出した1行（「なし」なら空）で、直し方の好みを知るために残す。
                           // later は、その日のうちに消しただけなので、日付が変わったら自動で入れてよいという印
let selected = todayKey(); // 表示している日
let lastToday = selected; // 「今日」として見ていた日。日付が変わったことに気づくために使う
let loaded = false;        // 保存してある日記を読み終えたか
let yearShown = 0;         // 月を選ぶ画面に出している年
let editingId = null;
let spotId = null;         // 開いている・直しているスポット
let ranging = null;        // カレンダーでまとめの期間を選んでいるとき { start, end, closed: おわりの日も押したか }
let tripId = null;         // 開いている・直しているまとめ。null なら新しく作る

/** 直した時刻。ほかの端末の時計が進んでいても、前の内容より必ず新しくする */
const stamp = (before) => Math.max(Date.now(), (before?.updatedAt ?? 0) + 1);
/** 消したものを戻すとき用。「消した」という知らせより新しくする */
const revived = (x) => ({ ...x, updatedAt: stamp(x) + 1 });

const newId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/* ---------- 表示 ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

let faces = null; // 日付 → その日の写真。自分で選んだもの、無ければ1枚目（日記が変わるまで使い回す）
let facesFrom = null, facesCount = 0;
function faceOf(key) {
  if (facesFrom !== entries || facesCount !== entries.length) {
    [facesFrom, facesCount, faces] = [entries, entries.length, new Map()];
    for (const e of entries.filter((x) => x.photos.length).sort(inOrder)) for (const p of e.photos) if (p.face || !faces.has(e.date)) faces.set(e.date, p);
  }
  return faces.get(key);
}

function dayButton(key, written, onPick, withPhoto) {
  const b = el("button", "day");
  b.type = "button";
  b.dataset.key = key;
  const has = written.has(key);
  b.classList.toggle("has", has);
  b.classList.toggle("today", key === todayKey());
  const on = key === selected && !ranging; // まとめの期間を選んでいる間は、選んだ日だけを目立たせる
  b.classList.toggle("on", on);
  if (on) b.setAttribute("aria-current", "date");
  if (ranging?.start <= key && key <= ranging.end) {
    b.classList.add("ranged");
    b.classList.toggle("range-start", key === ranging.start);
    b.classList.toggle("range-end", key === ranging.end);
    b.setAttribute("aria-pressed", "true");
  }
  const around = tripsOn(key);
  if (around.length) {
    b.classList.add("trip");
    b.classList.toggle("trip-start", !tripsOn(addDays(key, -1)).length);
    b.classList.toggle("trip-end", !tripsOn(addDays(key, 1)).length);
  }
  const kind = dayKind(key);
  if (kind) b.classList.add(`k-${kind}`);
  b.setAttribute("aria-label", [formatDate(key), holidayOf(key), has && "日記あり", ...around.map((t) => t.title), topicOf(key) && `トピック「${topicOf(key)}」`].filter(Boolean).join(" "));
  b.classList.toggle("future", key > todayKey());
  b.append(el("b", "", fromKey(key).getDate()), el("i"));
  const face = withPhoto && faceOf(key);
  if (face) { b.classList.add("face"); b.querySelector("b").prepend(thumbImage(face)); }
  if (withPhoto && kind) b.append(el("span", "off-frame")); // 土日祝の枠
  if (withPhoto && topicOf(key)) b.insertAdjacentHTML("beforeend", TOPIC_MARK);
  b.addEventListener("click", () => onPick(key));
  return b;
}

const tripsOn = (key) => trips.filter((t) => t.start <= key && key <= t.end);
const writtenDays = () => new Set(entries.map((e) => e.date));

/** n か月ずらした月の、同じ日（31日が無い月は、その月の最後の日） */
function shiftMonth(key, n, day = fromKey(key).getDate()) {
  const d = fromKey(key);
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return toKey(new Date(d.getFullYear(), d.getMonth() + n, Math.min(day, last)));
}
let turned = null; // 月をめくって着いた { key, day }。1/31 → 2/28 の次が 3/28 にならないように、もとの日を覚えておく
function turnMonth(n) {
  const day = turned?.key === selected ? turned.day : fromKey(selected).getDate();
  turned = { key: shiftMonth(selected, n, day), day };
  select(turned.key);
}

/** その月の日付のボタン。1日の曜日まで空ける */
function monthCells(key, written, onPick) {
  const first = fromKey(key);
  first.setDate(1);
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const days = Array.from({ length: last }, (_, i) => dayButton(addDays(toKey(first), i), written, onPick, true));
  if (!ranging) nameTrips(days);
  return [...Array.from({ length: first.getDay() }, () => el("span")), ...days];
}

/** まとめの帯に名前を入れる。週で切れるたびに入れ直す。1マスで入りきらない名前は「まとめ」「つづき」にする */
function nameTrips(days) {
  for (let i = 0, n; i < days.length; i += n) {
    n = 1;
    const key = days[i].dataset.key, trip = tripsOn(key)[0];
    if (!trip) continue;
    while (fromKey(key).getDay() + n < 7 && days[i + n] && tripsOn(days[i + n].dataset.key)[0] === trip) n++;
    const name = el("span", "trip-name", n > 1 || trip.title.length <= 4 ? trip.title : trip.start === key ? "まとめ" : "つづき");
    name.style.setProperty("--n", n);
    name.classList.toggle("one", n === 1);
    days[i].append(name);
    for (const b of days.slice(i, i + n)) b.classList.add("named");
  }
}

/** 上の日付の並び。前後の週（月）も左右に置いて、めくれるようにする */
function renderWeeks() {
  hideDayPop();
  const written = writtenDays();
  if (!monthView || monthList) ranging = null;
  renderRange();
  document.body.classList.toggle("month-view", monthView);
  document.body.classList.toggle("month-list", monthView && monthList);
  for (const b of $("month-shape").children) b.setAttribute("aria-pressed", (b.dataset.is === "list") === monthList);
  $("view-toggle").setAttribute("aria-expanded", monthView);
  $("view-toggle").setAttribute("aria-label", monthView ? "カレンダーを閉じる" : "カレンダーを開く");
  $("view-prev").hidden = $("view-next").hidden = !monthView;
  if (monthView) {
    $("track").replaceChildren(...[-1, 0, 1].map((n) => {
      const page = el("div", "week");
      page.inert = n !== 0;
      page.append(...monthCells(shiftMonth(selected, n), written, ranging ? pickRange : openDay));
      return page;
    }));
    $("weeks").style.setProperty("--rows", Math.ceil($("track").children[1].childElementCount / 7));
    return;
  }
  const start = weekStart(selected);
  $("track").replaceChildren(...[-7, 0, 7].map((offset) => {
    const week = el("div", "week");
    week.inert = offset !== 0;
    for (let i = 0; i < 7; i++) week.append(dayButton(addDays(start, offset + i), written, select));
    return week;
  }));
}

/**
 * 並べたり見せたりする時刻。あとから「10:30 昼ご飯」と書いた日記も、先頭の時刻の所に並べる。
 * 書いた時刻より後の時刻（夜中に書いた「19:30 出発」など）は前の日のことなので使わない。timeSet は、自分で時刻を選んだ印
 */
const timeCache = new WeakMap();
function timeOf(e) {
  let time = timeCache.get(e);
  if (time) return time;
  const written = e.timeSet ? null : leadingTime(e.text);
  time = written && written <= e.time ? written : e.time;
  timeCache.set(e, time);
  return time;
}
/** 文の先頭の時刻と違う時刻を選んだら、選んだほうを使う印を付ける */
const chosenTime = (time, text) => { const written = leadingTime(text); return { time, ...(written && written !== time && { timeSet: true }) }; };

/** あとから書き足した日記の、実際に送った日時「12/27 17:20」。記録した時刻とほとんど同じ（30分未満）なら空 */
function sentLate(e) {
  if (!e.createdAt || Math.abs(e.createdAt - new Date(`${e.date}T${timeOf(e)}`)) < 30 * 60000) return "";
  const d = new Date(e.createdAt);
  const year = d.getFullYear() === fromKey(e.date).getFullYear() ? "" : `${d.getFullYear()}/`;
  return `${year}${d.getMonth() + 1}/${d.getDate()} ${toTime(d)}`;
}

const inOrder = (a, b) => a.date.localeCompare(b.date) || timeOf(a).localeCompare(timeOf(b)) || a.createdAt - b.createdAt;

/** 日付の下のひとこと。旅の間は「〇〇旅・3日目」、ふだんは件数 */
function dayNote() {
  if (!loaded && !entries.length) return [el("span", "", "\u00a0")];
  const list = entries.filter((e) => e.date === selected);
  const trip = tripsOn(selected)[0];
  if (monthView) return [el("span", "", `日記${entries.filter((e) => e.date.startsWith(selected.slice(0, 7))).length}件`)];
  if (!trip) return [el("span", "", list.length ? amount(list) : selected > todayKey() ? "これからの日" : "まだ書いていません")];
  const chip = button("in-trip", "", () => openTrip(trip.id, selected));
  chip.append(el("span", "", trip.title), `${dayNumber(trip.start, selected)}日目`);
  chip.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>');
  return [chip];
}

function tripChip(trip) {
  const chip = el("button", "chip");
  chip.type = "button";
  chip.append(el("span", "", trip.title), el("small", "", `${dayNumber(trip.start, selected)}日目`));
  chip.addEventListener("click", () => openTrip(trip.id, selected));
  return chip;
}

function button(className, label, onClick) {
  const b = el("button", className);
  b.type = "button";
  if (label) b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}

function photoGrid(entry, photos) {
  const n = photos.length;
  const grid = el("div", "photos" + (n === 1 ? " one" : ""));
  grid.style.setProperty("--cols", n === 1 ? 1 : n % 3 && n < 5 ? 2 : 3);
  if (n === 3) grid.classList.add("three");
  grid.append(...photos.map((p) => {
    const i = entry.photos.indexOf(p);
    const b = button("", `写真${i + 1}を大きく見る`, (e) => { e.stopPropagation(); openViewer(entry, i, photosAround(b)); });
    const img = thumbImage(p);
    img.draggable = false; // 長押しで、画像をつまむ動きにならないように
    b.append(img);
    return b;
  }));
  return grid;
}

/** 文の中のURLを、押すと開くものにする。YouTube の動画は、サムネイルのついた札にする */
function urlLink({ url, name, movie, play }) {
  const a = Object.assign(el("a", "url", `${name}のリンク`), { href: url, target: "_blank", rel: "noopener noreferrer", draggable: false });
  a.addEventListener("click", (e) => e.stopPropagation()); // 日記を直す画面は開かない
  if (play) a.classList.add("play");
  if (!movie) return a;
  a.classList.add("movie");
  const pic = el("span", "pic");
  a.prepend(pic);
  movieImage(movie).then((src) => { pic.style.backgroundImage = `url(${src})`; }, () => { a.classList.remove("movie"); pic.remove(); }); // 取れなければ、ふつうのリンクにする
  return a;
}

function entryRow(entry) {
  const isInside = (p) => p.inside && !FRAMELESS.includes(skin);
  const row = el("div", "entry");
  row.dataset.id = entry.id;
  const time = button("time", `${timeOf(entry)} を直す`, () => openEditor(entry));
  time.textContent = timeOf(entry);
  if (entry.star) { time.append(el("i", "fav", "★")); time.setAttribute("aria-label", `${timeOf(entry)} お気に入り を直す`); }
  const body = el("div", "body");
  const late = sentLate(entry);
  const sent = el("small", "sent", `（${late}）`);
  sent.title = "実際に送信した日時";
  if (entry.text) {
    // 中にスポットのリンクが入るので、ここ自体はボタンにしない（キーボードでは時刻のボタンから直せる）
    const words = el("div", "words");
    words.addEventListener("click", () => { if (!String(getSelection())) openEditor(entry); });
    let at = 0;
    const urls = urlsIn(entry.text);
    const spots = spotsIn(entry).filter((x) => urls.every((u) => x.to <= u.from || x.from >= u.to));
    for (const { from, to, spot, url, name, movie, play } of [...urls, ...spots].sort((a, b) => a.from - b.from)) {
      const link = url ? urlLink({ url, name, movie, play }) : button("link", "", (e) => { e.stopPropagation(); openSpot(spot.id); });
      if (spot) link.textContent = entry.text.slice(from, to);
      words.append(entry.text.slice(at, from), link);
      at = to;
      if (movie && entry.text[at] === "\n") at++; // 札はそれだけで1行になるので、あとの改行は要らない
    }
    words.append(entry.text.slice(at));
    if (late) words.append(sent);
    // 埋め込んだ写真は、文と同じ枠の中に入れる
    const inside = entry.photos.filter(isInside);
    if (inside.length) words.append(photoGrid(entry, inside));
    body.append(words);
  }
  if (entry.photos.length) row.classList.add("with-photos");
  const outside = entry.photos.filter((p) => !isInside(p) || !entry.text);
  if (outside.length) body.append(photoGrid(entry, outside));
  if (late && !entry.text) body.append(sent);
  row.append(time, body);
  markUnsent(row);
  return row;
}

/* ---------- まだ送れていない日記 ---------- */

let unsent = new Set(); // 文か写真が、まだクラウドに届いていない日記の id
let unsentTimer = 0;
let unsentRun = 0;
let stuck = false;      // 圏外などで、送れずに待っているものがあったか

function markUnsent(row) {
  const mark = row.querySelector(".unsent");
  if (!unsent.has(row.dataset.id)) mark?.remove();
  else if (!mark) row.querySelector(".body").append(el("small", "unsent", "送信待ち"));
}

/** つながっているときは、すぐ送り終わるので少し待ってから印を出す（書くたびにちらつかないように） */
function watchUnsent() {
  unsentTimer ||= setTimeout(async () => {
    unsentTimer = 0; // 調べている間に変わった分は、もう一度調べる
    const run = ++unsentRun;
    try {
      const found = await findUnsent(entries);
      if (run !== unsentRun) return;
      unsent = found;
      syncState.waiting = unsent.size;
      document.querySelectorAll(".entry[data-id]").forEach(markUnsent);
      renderSync();
      if (unsent.size) stuck ||= !!cannotSend();
      else if (stuck) { stuck = false; if (syncState.phase === "on") toast("送信待ちだった日記を、すべて送りました"); }
    } catch (e) { console.error(e); }
  }, cannotSend() ? 150 : 1500);
}
const cannotSend = () => navigator.onLine === false || syncState.error;

/** 「1年前の今日」。何があった日か、ひと目で思い出せるように、写真と文を少し見せる */
function pastCard(big) {
  const written = writtenDays();
  const word = selected === todayKey() ? "今日" : "同じ日";
  const years = [...written].filter((d) => d.slice(5) === selected.slice(5) && d < selected).sort().reverse()
    .map((d) => [`${Number(selected.slice(0, 4)) - Number(d.slice(0, 4))}年前の${word}`, d]);
  // 1年前が無い日は、もう少し近い同じ日を出す（何も書いていない日だけ）
  const near = big && selected === todayKey() ? [[6, "半年前"], [3, "3か月前"], [1, "1か月前"]].map(([n, name]) => [`${name}の${word}`, shiftMonth(selected, -n)]).filter(([, d]) => written.has(d)) : [];
  if (years.length > 1) return [yearStrip(years.map(([, d]) => d))];
  const [found] = [...years, ...near];
  if (!found) return [];
  const [title, day] = found;
  const list = entries.filter((e) => e.date === day).sort(inOrder);
  const photo = faceOf(day);
  const line = topicOf(day) || brief((list.find((e) => e.photos.includes(photo) && e.text) ?? tellingFirst(list)[0])?.text ?? "");
  const card = button("past-card" + (big ? " big" : ""), "", () => select(day));
  const about = el("div");
  about.append(el("small", "", `${title}・${big ? formatDate(day) : `日記${list.length}件`}`), el("p", "", line || `写真${photoCount(list)}枚`));
  if (big && list.length > 1) about.append(el("small", "more", `ほか${list.length - 1}件を読む`));
  if (photo) card.append(thumbImage(photo));
  card.append(about);
  return [card];
}

/** 前後の、日記のある日へ。読み終えたら、そのまま続けて読めるように */
function dayPager() {
  const days = [...writtenDays()].sort();
  const before = days.findLast((d) => d < selected), after = days.find((d) => d > selected);
  const nav = el("nav", "pager");
  nav.setAttribute("aria-label", "前後の日記");
  for (const [day, name] of [[before, "prev"], [after, "next"]]) {
    if (!day) { nav.append(el("span")); continue; }
    const b = button(name, `${name === "prev" ? "前" : "次"}の日記 ${formatDate(day)}`, () => select(day));
    b.append(el("small", "", name === "prev" ? "前の日記" : "次の日記"), el("span", "", dayText(day)));
    nav.append(b);
  }
  return nav;
}

/** となりの日記の日。今日は、まだ書いていなくても含める。way は -1 が前、1 が次 */
function dayBeside(way) {
  let near = "";
  for (const d of [todayKey(), ...entries.map((e) => e.date)]) if (way < 0 ? d < selected && d > near : d > selected && (!near || d < near)) near = d;
  return near;
}
sideTurn($("timeline"), $("turn-sign"), {
  usable: () => !monthView && (!when || folded) && !picking, // 書いている途中で日が変わると、別の日に入ってしまう
  name: (way) => { const d = dayBeside(way); return d && (d === todayKey() ? "今日" : dayText(d)); },
  go: (way) => { const d = dayBeside(way); if (d) select(d); },
});

/* レイアウトと並び順。この端末での見え方なので、控えには入れない */
const LAYOUTS = { standard: "標準", chat: "チャット", card: "カード", heading: "日付の見出し", thread: "スレッド" };
const setting = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const keepSetting = (key, value) => { try { localStorage.setItem(key, value); } catch { /* 次に開いたとき標準に戻るだけ */ } };
let monthView = setting("nikki-view", "week") === "month"; // 上に1か月分を出しているか
let monthList = setting("nikki-month-shape", "grid") === "list"; // 1か月分を、カレンダーではなく一覧で出すか
const PREVIEW = 3;                                          // カレンダーの下に出す日記の数
let layout = setting("nikki-layout", "standard");
if (!Object.hasOwn(LAYOUTS, layout)) layout = "standard";
let newestFirst = setting("nikki-order", "old") === "new";
/* 着せ替え。色と形は skins.css。「にっき」のほかは、並べ方も着せ替えに合わせて決まる */
const SKINS = { nikki: "にっき", line: "LINE風", x: "X風", insta: "Instagram風", notion: "Notion風", discord: "Discord風", memo: "昔のiPhoneメモ風", duo: "Duolingo風", mixi: "昔のmixi風" };
const FRAMELESS = ["insta", "memo"]; // 文に枠が無く、写真に決まった置き方がある着せ替え。枠の中の写真も、その置き方で出す
let skin = setting("nikki-skin", "nikki");
if (!Object.hasOwn(SKINS, skin)) skin = "nikki";
const layoutNow = () => skin === "nikki" ? layout : "skin";

function wearLayout(box, name) {
  for (const n of [...Object.keys(LAYOUTS), "skin"]) box.classList.toggle(`lay-${n}`, n === name);
}

/** 1日分。日付の見出しはレイアウトごとに形が違う */
function dayBlock(name, key, rows) {
  const block = el("div", "day-block");
  const list = el("div");
  list.append(...rows);
  if (name !== "standard") {
    const d = fromKey(key);
    const today = key === todayKey();
    const weekday = WEEKDAYS[d.getDay()];
    const head = el("div", "day-head");
    if (name === "chat" || name === "skin") head.append(el("b", "", (today ? "今日・" : "") + formatDate(key)));
    if (name === "card") head.append(el("b", "", d.getDate()), `${weekday}曜`);
    if (name === "heading") {
      const words = el("div");
      words.append(el("strong", "", `${weekday}曜`), `${d.getMonth() + 1}月${today ? "・今日" : ""}`);
      head.append(el("b", "", d.getDate()), words);
    }
    if (name === "thread") head.append(el("b", "", `${d.getDate()} ${weekday}`), today ? "今日" : "");
    block.append(head);
  }
  block.append(list);
  return block;
}

function renderTimeline(addedId) {
  // 読み終える前に「まだ書いていません」と出すと、消えたように見える
  if (!loaded && !entries.length) return $("timeline").replaceChildren(el("p", "empty waiting", "日記を開いています…"));
  if (monthView && monthList) return renderMonthList();
  const chips = tripsOn(selected).slice(1).map(tripChip); // 1つめの旅は、日付の下に出る
  if (monthView && topicOf(selected)) chips.unshift(topicCard(selected)); // カレンダーでは、日付の上ではなく、その日の日記の上に出す
  const ask = monthView ? [] : tourCard();
  const list = entries.filter((e) => e.date === selected).sort(inOrder);
  if (newestFirst) list.reverse();
  if (!list.length) {
    const today = selected === todayKey();
    const past = loaded && !monthView && selected <= todayKey() ? pastCard(true) : [];
    const empty = el("p", "empty", selected > todayKey() ? "この日は、これからです。\n予定や楽しみを書いておけます。" : !today ? "この日の日記はありません。" : past.length ? "今日の1行目を、どうぞ。" : "今日はまだ何も書いていません。\nひとことだけでも、どうぞ。");
    $("timeline").replaceChildren(...chips, ...ask, ...past, empty, ...(entries.length && !monthView ? [dayPager()] : []));
    if (loaded && !entries.length && !trips.length && !savedSpots.length) {
      const login = button("text", "", openSync);
      login.textContent = "ログインして引き継ぐ";
      const move = button("text", "", () => $("import-file").click());
      move.textContent = "控えのZIPから引き継ぐ";
      $("timeline").append(login, move);
    }
    return;
  }
  let shown = list;
  if (monthView && list.length > PREVIEW) {
    shown = list.slice(0, PREVIEW);
    // いま書いたものは、先頭の数件に入らなくても見えるようにする
    const added = list.find((e) => e.id === addedId);
    if (added && !shown.includes(added)) shown.splice(-1, 1, added);
  }
  const block = dayBlock(layoutNow(), selected, shown.map((e) => {
    const row = entryRow(e);
    row.classList.toggle("new", e.id === addedId);
    // カレンダーの下では文を2行で切るので、枠の中の写真は下に出す
    const inside = monthView && row.querySelector(".words .photos");
    if (inside) row.querySelector(".words").after(inside);
    return row;
  }));
  block.classList.toggle("preview", monthView);
  $("timeline").replaceChildren(...chips, ...(newestFirst ? ask : []), block, ...(newestFirst ? [] : ask), ...(monthView ? [] : [...pastCard(false), dayPager()]));
  if (monthView) {
    const all = button("text", "", () => setMonthView(false));
    all.textContent = list.length > shown.length ? `この日の日記をすべて見る（ほか${list.length - shown.length}件）` : "この日の日記を開く";
    $("timeline").append(all);
  }
  if (addedId) $("timeline").querySelector(".new")?.scrollIntoView({ block: "nearest" });
  if (addedId) ask[0]?.scrollIntoView({ block: "nearest" }); // 「帰宅」と書いたときに、下に出たことに気づけるように
}

function render(addedId) {
  updateSpots();
  draw(addedId);
}
function draw(addedId) {
  const today = selected === todayKey();
  // 今年でなければ、年は小さく上に添える（狭い画面でも日付が欠けないように）
  const [, year, day] = formatDate(selected).match(/^(\d+年)?(.+)$/);
  $("date").replaceChildren(...(monthView ? [`${fromKey(selected).getFullYear()}年${fromKey(selected).getMonth() + 1}月`] : [...(year ? [el("small", "", year)] : []), day]));
  $("day-note").replaceChildren(...dayNote());
  $("go-today").hidden = today;
  renderTopic();
  // 書いていない日と、1か月の一覧（どの日のことか分からない）では見えなくする。場所は空けておき、日を変えても見出しがずれないようにする
  $("open-copying").disabled = (monthView && monthList) || !entries.some((e) => e.date === selected);
  $("open-copying").setAttribute("aria-label", `日記をつなげて見る${monthView ? `（${dayText(selected)}）` : ""}`);
  // ほかの日を見ているときは、その日に書くことが分かるようにする
  renderWhen();
  $("draft").placeholder = today ? hello() : `${fromKey(selected).getMonth() + 1}月${fromKey(selected).getDate()}日に書く`;
  renderWeeks();
  renderTimeline(addedId);
}

/** 書く欄の声かけ。時間帯と、旅のとちゅうかどうかで変える */
function hello() {
  const h = new Date().getHours();
  if (h >= 22 || h < 4) return "寝る前に、ひとこと";
  if (tripsOn(selected).length) return `${dayNumber(tripsOn(selected)[0].start, selected)}日目、どんな感じ？`;
  return h < 10 ? "おはよう。今朝はどう？" : h < 18 ? "いま、どんな感じ？" : "今日はどんな日だった？";
}

/* ---------- 本日のトピック ---------- */

const TOPIC_MARK = $("topic").querySelector("svg").outerHTML;
const topicOf = (key) => topics.find((t) => t.id === key)?.text ?? "";
const topicName = (key) => (key === todayKey() ? "本日のトピック" : `${monthDay(key)}のトピック`);
function topicLine(text) {
  const line = el("strong", "topic-line");
  line.innerHTML = TOPIC_MARK;
  line.append(el("span", "", text));
  return line;
}
function topicCard(key) {
  const card = button("topic-card", `${topicName(key)}「${topicOf(key)}」を直す`, () => editTopic(key));
  card.append(el("small", "", topicName(key)), topicLine(topicOf(key)));
  return card;
}

let remade = null;  // 直す欄で AI にまとめ直してもらった { key, line }
let tapMissed = ""; // 押してもまとめられなかった日。次に押したら、自分で書く欄を開く
let topicDay = ""; // 書いている・直しているトピックの日。書いていなければ空
function renderTopic() {
  const text = topicOf(selected), b = $("topic"), busy = gathering === selected;
  b.hidden = !!topicDay;
  b.classList.toggle("none", !text || busy);
  b.classList.toggle("long", [...text].length > 18); // 少し小さくして、1行に収まる分を増やす
  b.querySelector("span").textContent = busy ? "まとめています…" : text || `＋ ${selected === todayKey() ? "本日" : "この日"}のトピック`;
  b.setAttribute("aria-label", `${topicName(selected)}${busy ? "をまとめています。押すと自分で書く" : text ? `「${text}」を直す` : selected < todayKey() ? "を入れる" : "を書く"}`);
}

/** その場で書く。その日の日記から選んで、短く直してもよい */
function editTopic(key) {
  hideDayPop();
  clearTimeout(leaving); // 日記の欄のキーボードを閉じてすぐ押したとき、あとから届く片づけで閉じないように
  if (topicDay && topicDay !== key) saveTopic(topicDay, $("topic-text").value); // ほかの日を書いている途中だったとき
  if (document.querySelector("dialog[open]")) goToDay(key);
  else if (key !== selected) select(key);
  topicDay = key;
  const box = $("topic-text");
  box.value = topicOf(key);
  box.placeholder = topicName(key);
  box.setAttribute("aria-label", topicName(key));
  // その日の日記を1件ずつ1行に縮めて、トピックらしい順に並べる
  const picks = [...new Set(entries.filter((e) => e.date === key).sort(inOrder).map((e) => [shorten(e.text), weight(e.text)]).sort((a, b) => b[1] - a[1]).map(([line]) => line).filter(Boolean))];
  $("topic-remake").hidden = key >= todayKey() || !linesOf(key).length || !gistReady();
  $("topic-remake").textContent = topicOf(key) ? "作り直す" : "AIでまとめる";
  $("topic-from").textContent = `${key === todayKey() ? "今日" : "この日"}の日記から選ぶ${$("topic-remake").hidden ? "（日記を長押ししても入ります）" : ""}`;
  $("topic-from").hidden = !picks.length;
  $("topic-picks").replaceChildren(...picks.map((text) => {
    const b = button("", "", () => { box.value = text; box.focus(); box.setSelectionRange(text.length, text.length); });
    b.textContent = text;
    keepKeyboard(b);
    return b;
  }));
  $("topic-form").hidden = false;
  document.body.classList.add("topic-on");
  renderTopic();
  $("topic-picks").scrollTop = 0;
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
}
/** 書いたものを残す。空にしたら、トピックの無い日にする（消さずに空で残し、自動で作り直されたり、別の端末から戻ったりしないように）。auto は、AI が出した1行のとき */
async function saveTopic(key, words, auto, fresh) {
  const text = words.replace(/\s+/g, " ").trim(), before = topics.find((t) => t.id === key);
  if (text === (before?.text ?? "")) return true;
  const from = remade?.key === key ? remade.line : fresh ? auto : before?.auto ?? auto; // fresh は、空の日にまとめ直したとき。前に消した1行と比べて「直した」と数えないように
  const next = { id: key, text, ...(from !== undefined && { auto: from }), ...(!text && key >= todayKey() && { later: true }), updatedAt: stamp(before) };
  if (!(await attempt(() => db.put("topics", next)))) return false;
  topics = merge(topics, [next]);
  refresh();
  learnSoon();
  if (!text) toast("トピックを消しました", "元に戻す", async () => {
    const back = { ...before, updatedAt: stamp(topics.find((t) => t.id === key)) };
    if (!(await attempt(() => db.put("topics", back)))) return;
    topics = merge(topics, [back]);
    refresh();
  });
  return true;
}
/** 欄を閉じる。ほかの所を押して離れたときも、書いた分は残す。残せなかったときは、書いたものが消えないように開いたままにする */
async function closeTopic(keep = true) {
  const key = topicDay;
  if (!key || (keep && !(await saveTopic(key, $("topic-text").value))) || topicDay !== key) return;
  topicDay = tapMissed = "";
  remade = null;
  remakeStop?.abort();
  $("topic-form").hidden = true;
  document.body.classList.remove("topic-on");
  renderTopic();
}
$("topic").addEventListener("click", () => tapTopic(selected));
$("topic-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (composing) await settleWords();
  await closeTopic();
  $("topic-text").blur();
});
keepKeyboard($("topic-form").querySelector("[type=submit]"));
$("topic-text").addEventListener("keydown", (e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); closeTopic(false); } });
// 離れてすぐは、変換中の字がまだ決まっていないことがある（iPhone）。少し待って、戻っていなければ残す
$("topic-form").addEventListener("focusout", (e) => {
  if ($("topic-form").contains(e.relatedTarget)) return;
  setTimeout(() => { if (!document.hasFocus() || !$("topic-form").contains(document.activeElement)) closeTopic(); }, 120);
});
document.addEventListener("visibilitychange", () => { if (document.hidden && topicDay) saveTopic(topicDay, $("topic-text").value); }); // そのままアプリが終わっても残るように

/* 日記を長押しすると、その1件をAIで1行にまとめて、トピックに入れる（gist.js）。AIが使えないときは、端末の中でまとめる（topic.js） */
const GIST_KEY = "nikki-gist-agreed"; // 文を外へ送ることを、この端末で一度確かめたか
const GRACE = 1000; // 押しまちがいのとき、送る前にやめられるように待つ（ミリ秒）
let gathering = ""; // まとめている途中のトピックの日
const gistReady = () => syncState.phase === "on" && navigator.onLine !== false;

async function gatherTopic(entry) {
  const key = entry.date, before = topics.find((t) => t.id === key), stop = new AbortController(), { signal } = stop;
  const row = () => document.querySelector(`#timeline .entry[data-id="${CSS.escape(entry.id)}"]`);
  gathering = key;
  row()?.classList.add("gathering");
  renderTopic();
  toast("トピックにまとめています", "やめる", () => stop.abort());
  let line = "", byAi = false;
  if (gistReady()) try {
    await new Promise((done) => { setTimeout(done, GRACE); signal.addEventListener("abort", done); });
    signal.throwIfAborted();
    line = await gist(brief(entry.text), signal);
    byAi = true;
  } catch (e) { if (!signal.aborted) console.error(e); }
  gathering = "";
  row()?.classList.remove("gathering");
  renderTopic();
  if (signal.aborted) return;
  line ||= shorten(entry.text);
  if (!line) return toast("まとめられることばがありませんでした", "自分で書く", () => editTopic(key));
  // 待っている間に自分で書いたものは、上書きしない
  if (topicDay === key || topicOf(key) !== (before?.text ?? "")) return toast("先に書いたトピックを残しました");
  if (!(await saveTopic(key, line, byAi ? line : undefined))) return;
  const day = key === selected ? "" : `${dayText(key)}の`;
  toast(byAi ? `${day}トピックに入れました` : `AIを使えなかったので、端末の中でまとめて${day}トピックに入れました`, "直す", () => editTopic(key), before && ["元に戻す", () => saveTopic(key, before.text)]);
}
let gistEntry = ""; // 送ってよいか聞いている日記の id
onHold("#timeline .entry .words", (words) => {
  const entry = entries.find((e) => e.id === words.closest(".entry").dataset.id);
  if (!entry || picking || gathering) return;
  let agreed = false;
  try { agreed = !!localStorage.getItem(GIST_KEY); } catch { /* 毎回聞く */ }
  if (agreed || maySend() || !gistReady()) { gatherTopic(entry); return; } // 1日分を送ってよいと答えた端末では、1件の分を聞き直さない
  gistEntry = entry.id;
  $("gist-ask").showModal();
}, { except: ".photos, a", touch: true });
$("gist-yes").addEventListener("click", () => {
  try { localStorage.setItem(GIST_KEY, "1"); } catch { /* 次も聞く */ }
  $("gist-ask").close();
  const entry = entries.find((e) => e.id === gistEntry);
  if (entry && !gathering) gatherTopic(entry);
});

/* 日付が変わったら、前の日のトピックを自動で入れる。聞かずに、知らせも出さずに入れ、変えたいときは押して直してもらう（2026-12-31 本人の希望）。
   nikki-auto-topic に、使い始めの日を残す。設定で切った端末は "off" */
const AUTO_KEY = "nikki-auto-topic";
const BACK = 7;              // しばらく開かなかったときに、さかのぼる日数
const AGAIN = 10 * 60000;    // うまくいかなかったとき、次に試すまで
const openedAt = Date.now();
let autoBusy = false, autoTimer = 0, autoFailed = 0;
const autoSetting = () => setting(AUTO_KEY, "");
const MADE_KEY = "nikki-auto-made"; // この端末でAIに頼み終えた日。入れたものが何かの理由で消えても、同じ日を何度も頼まないように
const madeDays = () => setting(MADE_KEY, "").split(" ").filter(isDateKey);

/** まだトピックを決めていない、終わった日。古い順 */
function daysToGather() {
  const today = todayKey(), since = isDateKey(autoSetting()) ? autoSetting() : addDays(today, -1);
  const made = madeDays();
  return Array.from({ length: BACK }, (_, i) => addDays(today, i - BACK)).filter((d) => {
    if (made.includes(d)) return false;
    const t = topics.find((x) => x.id === d);
    return d >= since && (!t || (t.later && !t.text)) && entries.some((e) => e.date === d && e.text.trim());
  });
}
/** その日の日記の文。AI へ送る形で、書いた順 */
const linesOf = (key) => entries.filter((e) => e.date === key && e.text.trim()).sort(inOrder).map((e) => brief(e.text));
/** 好みを知るための例。直したもの・消したものと、自分で書いたもの。新しいものから */
function topicSamples(key) {
  const recent = topics.filter((t) => t.id !== key).sort((a, b) => b.id.localeCompare(a.id));
  return {
    fixed: recent.filter((t) => t.auto !== undefined && t.auto !== t.text && !t.later).slice(0, 12).map((t) => [t.auto, t.text]),
    own: recent.filter((t) => t.auto === undefined && t.text).slice(0, 5).map((t) => t.text),
    memo: memoOf()?.memo ?? "",
  };
}
async function autoTopics() {
  // ほかの端末で書いた分や、もう入れてあるトピックが届いてから（今日になってから、同期が1回済むのを待つ）
  if (autoBusy || gathering || topicDay || document.hidden || autoSetting() === "off" || !gistReady() || syncState.okAt < Math.max(openedAt, +fromKey(todayKey())) || Date.now() - autoFailed < AGAIN) return;
  if (!autoSetting()) { keepSetting(AUTO_KEY, addDays(todayKey(), -1)); renderAuto(); } // はじめての端末では、昨日の分から
  const days = daysToGather();
  if (!days.length) return;
  autoBusy = true;
  let made = false;
  try {
    for (const key of days) {
      const line = await gistOfDay(linesOf(key), topicSamples(key), new AbortController().signal);
      keepSetting(MADE_KEY, [...madeDays().filter((d) => d >= addDays(todayKey(), -BACK) && d !== key), key].join(" "));
      const before = topics.find((t) => t.id === key);
      if (topicDay === key || (before && !before.later) || autoSetting() === "off") continue; // 待っている間に、自分で書いた・やめた
      // 時刻は、その日の始まりにする。ほかの端末で先に書いたものがあとから届いても、自動の分が負けるように
      const next = { id: key, text: line, auto: line, updatedAt: Math.max(+fromKey(key), (before?.updatedAt ?? 0) + 1) };
      if (!(await attempt(() => db.put("topics", next)))) break;
      topics = merge(topics, [next]);
      if (line) made = true;
    }
  } catch (e) { console.error(e); autoFailed = Date.now(); }
  autoBusy = false;
  if (!made) return;
  if (topicDay) renderTopic(); else refresh();
}
setInterval(() => autoTopics().catch(console.error), 60000); // 開いたまま日付が変わったときや、書き終わるのを待っていたとき
const autoSoon = () => { clearTimeout(autoTimer); autoTimer = setTimeout(() => autoTopics().catch(console.error), 1500); };

function setAuto(value) {
  keepSetting(AUTO_KEY, value);
  autoFailed = 0;
  renderAuto();
  if (value !== "off") autoSoon();
}
function renderAuto() {
  const on = autoSetting() !== "off";
  $("auto-on").checked = on;
  $("memo-brief").textContent = on ? "前の日の分を、AIが自動で入れます" : "自動では入れません";
}
$("auto-on").addEventListener("change", (e) => setAuto(e.target.checked ? addDays(todayKey(), -1) : "off"));
renderAuto();

/* 上のトピックを押したとき。過去の日で空なら、その日の日記をまとめて入れる。入っていれば直す。今日の分は、日付が変わると自動で入るので、押したら自分で書く */
const DAY_KEY = "nikki-day-gist"; // 1日分を送ってよいか（"1"／"off"）。前の日のトピックを自動で入れる端末では聞かない
const maySend = () => autoSetting() !== "off" || setting(DAY_KEY, "") === "1";
let askedBy = "";                 // 送ってよいか聞いたあと、続けてすること（"remake"）
let tapStop = null;               // まとめている途中の、やめるための手がかり
function tapTopic(key) {
  if (gathering === key && tapStop) { tapStop.abort(); return editTopic(key); } // 待たずに自分で書く
  const agreed = maySend();
  if (key >= todayKey() || topicOf(key) || tapMissed === key || gathering || !gistReady() || !linesOf(key).length || (!agreed && setting(DAY_KEY, "") === "off")) return editTopic(key);
  if (agreed) gatherDay(key); else { askedBy = ""; $("day-ask").showModal(); }
}
async function gatherDay(key) {
  const before = topicOf(key), stop = tapStop = new AbortController();
  gathering = key;
  renderTopic();
  let line = "", failed = false;
  try { line = await gistOfDay(linesOf(key), topicSamples(key), stop.signal); } catch (e) { failed = true; if (!stop.signal.aborted) console.error(e); }
  if (tapStop === stop) { tapStop = null; gathering = ""; }
  renderTopic();
  if (stop.signal.aborted) return;
  if (topicDay === key || topicOf(key) !== before) return; // 待っている間に、自分で書いた・ほかから届いた
  if (!line) {
    tapMissed = key;
    return toast(failed ? "いまはAIでまとめられませんでした" : "トピックになりそうなことが見つかりませんでした", "自分で書く", () => editTopic(key));
  }
  if (!(await saveTopic(key, line, line, true))) return;
  if (key !== selected) toast(`${dayText(key)}のトピックを入れました「${line}」`, "直す", () => editTopic(key));
}
$("day-yes").addEventListener("click", () => { keepSetting(DAY_KEY, "1"); $("day-ask").close(); if (askedBy !== "remake") return tapTopic(selected); editTopic(selected); remakeTopic(); });
$("day-no").addEventListener("click", () => { keepSetting(DAY_KEY, "off"); $("day-ask").close(); editTopic(selected); });

/* 直す欄の「作り直す」。まとめ直したものを欄に入れるだけで、残すのは「決める」を押したとき */
let remakeStop = null;
async function remakeTopic() {
  if (remakeStop) return;
  if (!maySend()) { askedBy = "remake"; $("day-ask").showModal(); return; }
  const key = topicDay, box = $("topic-text"), b = $("topic-remake"), was = box.value, name = b.textContent, stop = remakeStop = new AbortController();
  b.textContent = "まとめています…";
  let line = "", failed = false;
  try { line = await gistOfDay(linesOf(key), topicSamples(key), stop.signal); } catch (e) { failed = true; if (!stop.signal.aborted) console.error(e); }
  remakeStop = null;
  if (stop.signal.aborted || topicDay !== key) return;
  b.textContent = name;
  if (!line) { $("topic-from").hidden = false; $("topic-from").textContent = failed ? "いまはAIでまとめられませんでした" : "トピックになりそうなことが見つかりませんでした"; return; }
  if (box.value !== was) return; // 待っている間に、自分で書いた
  remade = { key, line };
  box.value = line;
  box.setSelectionRange(line.length, line.length);
}
$("topic-remake").addEventListener("click", remakeTopic);
keepKeyboard($("topic-remake"));

/* 好みのメモ。直した・消した・自分で書いたトピックから AI が作り、次にまとめるときに使う。
   同期と控えに乗るように、topics に { id: "memo", text: "", memo, learned: 最後に学んだ時刻 } として置く（text が空なので、トピックとしては出ない） */
const MEMO = "memo";
const LEARN_AFTER = 3, LEARN_DAYS = 12; // 何回直したら学ぶか・見本にする日数
let learning = false, learnFailed = 0, learnTimer = 0;
const memoOf = () => topics.find((t) => t.id === MEMO);
/** 本人が決めたトピックの日。新しく決めたものから */
const fixedDays = () => topics.filter((t) => isDateKey(t.id) && !t.later && (t.auto === undefined ? t.text : t.auto !== t.text) && linesOf(t.id).length).sort((a, b) => b.updatedAt - a.updatedAt);
const newlyFixed = () => fixedDays().filter((t) => t.updatedAt > (memoOf()?.learned ?? 0)).length;
async function saveMemo(memo, learned) {
  const before = memoOf(), next = { id: MEMO, text: "", memo, learned, updatedAt: stamp(before) };
  if (!(await attempt(() => db.put("topics", next)))) return false;
  topics = merge(topics, [next]);
  return true;
}
/** asked は、設定の画面で押したとき。自動では、何回か直すごとに1回 */
async function learn(asked) {
  if (learning || !gistReady() || (!asked && (!maySend() || newlyFixed() < LEARN_AFTER || Date.now() - learnFailed < AGAIN))) return;
  const days = fixedDays().slice(0, LEARN_DAYS), before = memoOf()?.memo ?? "", at = Date.now();
  if (!days.length) return;
  learning = true;
  renderMemo();
  let memo = "";
  try { memo = await learnMemo(days.map((t) => ({ day: linesOf(t.id), ...(t.auto !== undefined && { ai: t.auto }), mine: t.text })), before, new AbortController().signal); } catch (e) { console.error(e); learnFailed = Date.now(); }
  learning = false;
  // 待っている間に本人が直したメモは、上書きしない
  const kept = memo && (memoOf()?.memo ?? "") === before && (!$("memo-page").open || $("memo-text").value.trim() === before) && await saveMemo(memo, at);
  if (kept && $("memo-page").open) $("memo-text").value = memo;
  renderMemo();
  if (asked) return toast(kept ? "好みのメモを新しくしました" : memo ? "書き直したメモを残しました" : "いまは学べませんでした。少しあとでもう一度押してください");
  if (kept && !before && !usingDraft()) toast("直したトピックから、好みのメモを作りました", "見る", openMemo);
}
const learnSoon = () => { renderMemo(); clearTimeout(learnTimer); learnTimer = setTimeout(() => learn().catch(console.error), 4000); };
setInterval(() => learn().catch(console.error), 60000); // 圏外で直した分は、つながってから
function renderMemo() {
  const memo = memoOf()?.memo, fixed = fixedDays().length, left = LEARN_AFTER - newlyFixed();
  $("memo-state").textContent = !fixed ? "まだ、直したトピックがありません。" : `直した・自分で決めたトピック：${fixed}日分${memo && left > 0 ? `（あと${left}回直すと、新しくします）` : ""}`;
  $("memo-learn").disabled = learning || !fixed || !gistReady();
  $("memo-learn").textContent = learning ? "学んでいます…" : "いまの分から学ぶ";
}
function openMemo() {
  $("memo-text").value = memoOf()?.memo ?? "";
  renderMemo();
  $("memo-page").showModal();
}
$("open-memo").addEventListener("click", openMemo);
$("memo-learn").addEventListener("click", () => learn(true).catch(console.error));
// 閉じたときに残す。空にしたら、いままでの分は忘れて、次に直した分から学ぶ
$("memo-page").addEventListener("close", async () => {
  const memo = $("memo-text").value.trim(), before = memoOf();
  if (memo === (before?.memo ?? "")) return;
  if (await saveMemo(memo, memo ? before?.learned ?? 0 : Date.now())) toast(memo ? "好みのメモを残しました" : "好みのメモを消しました");
  renderMemo();
});

/* 日付の長押しで、その日のトピックを吹き出しに出す */
let popKey = null; // Android の「戻る」で閉じるため
function hideDayPop() {
  const pop = $("day-pop");
  if (pop.matches(":popover-open")) pop.hidePopover();
  document.querySelector("#track .held")?.classList.remove("held");
  popKey?.destroy();
  popKey = null;
}
function showDayPop(day) {
  if (ranging) return;
  hideDayPop();
  const key = day.dataset.key, pop = $("day-pop"), text = topicOf(key);
  const list = entries.filter((e) => e.date === key).sort(inOrder);
  pop.setAttribute("aria-label", topicName(key));
  pop.replaceChildren(el("small", "", `${dayText(key)}${list.length ? `・${amount(list)}` : ""}`));
  if (text) pop.append(topicLine(text));
  else {
    const write = button("", `${topicName(key)}を書く`, () => editTopic(key));
    write.textContent = "＋ トピックを書く";
    pop.append(el("p", "", headlineOf(key, list) || (list.length ? `写真${photoCount(list)}枚` : key > todayKey() ? "これからの日です" : "この日の日記はありません")), write);
  }
  day.classList.add("held");
  pop.showPopover();
  const at = day.getBoundingClientRect(), app = $("app").getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  const left = Math.max(app.left + 10, Math.min(app.right - w - 10, at.left + at.width / 2 - w / 2));
  const below = at.top - h - 10 < app.top + 4; // 上に入らないときは、下に出す
  pop.classList.toggle("below", below);
  pop.style.left = `${left}px`;
  pop.style.top = `${below ? at.bottom + 9 : at.top - h - 9}px`;
  pop.style.setProperty("--tip", `${at.left + at.width / 2 - left}px`);
  if ("CloseWatcher" in self) { popKey = new CloseWatcher(); popKey.onclose = () => { popKey = null; hideDayPop(); }; }
}
onHold("#track .day", showDayPop);
document.addEventListener("pointerdown", (e) => { if (!$("day-pop").contains(e.target)) hideDayPop(); }, true);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideDayPop(); });
window.addEventListener("resize", hideDayPop);

let atEnd = false, sizeSeen = 0; // いちばん下を見ているか・そのとき測った高さ
/** 今日を開いたら、いま書いたばかりの所（いちばん下）を見せる。前の日を読むときは朝から */
function toLatest() {
  const box = $("timeline");
  showWeek();
  atEnd = selected === todayKey() && !newestFirst && !monthView; // 開いた直後は、高さがまだ決まっておらず scroll では分からない
  box.scrollTop = atEnd ? box.scrollHeight : 0;
}

$("timeline").addEventListener("scroll", (e) => {
  // 高さが変わった直後にも scroll が来る。それで「終わりから離れた」と決めると、キーボードが出たときに直前の日記が隠れる
  if (e.target.clientHeight !== sizeSeen) return;
  atEnd = e.target.scrollTop + e.target.clientHeight >= e.target.scrollHeight - 24;
}, { passive: true });
// キーボードが出て狭くなっても、終わり（最後に書いた日記）を見せたままにする。新しい順のときは、書き始めに上を見せる
new ResizeObserver(() => { sizeSeen = $("timeline").clientHeight; if (atEnd && !newestFirst) $("timeline").scrollTop = $("timeline").scrollHeight; }).observe($("timeline"));

/** 開いているまとめの画面も含めて描き直す */
function refresh() {
  render();
  if ($("trips").open) renderUnits();
  if ($("trip").open) renderTrip();
  if ($("covers").open) renderCovers();
  if ($("spot").open) renderSpot();
  if ($("sameday").open) renderSameDay();
  if ($("copying").open) renderCopying();
  if ($("year").open) renderYearPage();
  if ($("search").open) renderSearch();
  renderBackupState();
}

function setMonthView(on) {
  monthView = on;
  keepSetting("nikki-view", on ? "month" : "week");
  render();
  toLatest();
}
$("view-toggle").addEventListener("click", () => setMonthView(!monthView));
$("view-prev").addEventListener("click", () => turnMonth(-1));
$("view-next").addEventListener("click", () => turnMonth(1));

function select(key) {
  selected = key;
  lastToday = todayKey(); // 日付が変わったあとに自分で選んだ日は、前の日でもそのまま開いておく
  render();
  toLatest();
}

/** 月の表示で日を押したとき。横向きのスマホでは、下に日記が出せないので、その日を開く */
const flat = matchMedia("(orientation: landscape) and (max-height: 480px)");
function openDay(key) {
  select(key);
  if (flat.matches && monthView) setMonthView(false);
}

// 知らせは、書く欄に重ねず、そのすぐ上に出す
new ResizeObserver(() => document.documentElement.style.setProperty("--composer", `${$("composer").offsetHeight}px`)).observe($("composer"));

let toastTimer;
let toastShown = false;

const opened = new Set(); // 開いている画面を、開いた順に
const noteOpen = (list) => { for (const { target: d } of list) { opened.delete(d); if (d.open) opened.add(d); } };
const openWatch = new MutationObserver(noteOpen);
for (const d of document.querySelectorAll("dialog")) openWatch.observe(d, { attributeFilter: ["open"] });
/** いちばん手前の画面。HTML での並びは、重なりの順とは限らない（「1年をふりかえる」の上に「まとめ」が開く） */
const frontPage = () => { noteOpen(openWatch.takeRecords()); return [...opened].at(-1); };

// 画面（dialog）が開いている間は、その外にあるボタンは押せない。いちばん手前の画面の中へ移してから出す
function hostToast() {
  const box = $("toast");
  if (box.matches(":popover-open")) box.hidePopover();
  (frontPage() ?? document.body).append(box);
  box.showPopover();
}

function hideToast() {
  toastShown = false;
  clearTimeout(toastTimer);
  if ($("toast").matches(":popover-open")) $("toast").hidePopover();
}

/** also は、ほかのボタン [文字, 押したとき]。渡した順に、左から置く（2つまで） */
function toast(message, action, onAction, ...also) {
  also = also.filter(Boolean);
  for (const b of $("toast").querySelectorAll(".also")) b.remove();
  $("toast").classList.toggle("two", also.length > 0);
  $("toast").classList.toggle("three", also.length > 1);
  const button = $("toast").querySelector("button"); // .also を外したあとなので、いつも右端のボタン
  $("toast").querySelector("span").textContent = message;
  button.hidden = !action;
  button.textContent = action ?? "";
  button.onclick = () => { hideToast(); onAction?.(); };
  button.before(...also.map(([text, run]) => Object.assign(el("button", "also", text), { type: "button", onclick: () => { hideToast(); run(); } })));
  toastShown = true;
  hostToast();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, also.length ? 10000 : action ? 7000 : 3500);
}

for (const d of document.querySelectorAll("dialog")) {
  d.addEventListener("close", () => { if (toastShown && $("toast").parentElement === d && !d.open) hostToast(); });
}

/** 保存に失敗したら知らせて false を返す。書いたものを画面から消さないため、呼ぶ側は必ず結果を見る */
async function attempt(work) {
  try {
    await work();
    return true;
  } catch (err) {
    saveFailed(err);
    return false;
  }
}

function saveFailed(err) {
  console.error(err);
  toast(err?.name === "QuotaExceededError"
    ? "端末の空き容量が足りず、保存できませんでした。"
    : "保存できませんでした。もう一度お試しください。");
}

/* ---------- 写真 ---------- */

const CROSS = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';

/** 付けた写真の並び。書く欄と直す画面の両方で使う */
function photoTray(box, onChange) {
  let list = [];
  const draw = () => {
    box.hidden = !list.length;
    box.replaceChildren(...list.map((p, i) => {
      const item = el("div");
      const remove = button("", `写真${i + 1}を外す`, () => tray.set(list.filter((x) => x !== p)));
      remove.innerHTML = CROSS;
      item.append(thumbImage(p), remove);
      return item;
    }));
  };
  const tray = {
    get list() { return list; },
    set(next) { list = next; draw(); onChange(); },
  };
  return tray;
}

/** 文と一緒に付けた写真は、文と同じ枠の中に入れる。before は直す前の日記で、そのときから文の外にあった写真は動かさない */
function framed(text, photos, before) {
  const kept = new Set(before?.text ? before.photos.map((p) => p.id) : []);
  return text ? photos.map((p) => (p.inside || kept.has(p.id) ? p : { ...p, inside: true })) : photos;
}

let photoTarget = null;
let addingPhotos = 0;
let choosing = false; // 写真を選びに行ってから、選んだ写真を付け終えるか、選ばずに閉じるまで
let nearby = null; // 近くの場所の一覧を出している間 { stop: 探すのをやめる }

function pickPhotos(tray) {
  photoTarget = tray;
  choosing = true;
  $("photo-file").click();
}
function donePicking() {
  choosing = false;
  tidyDraft();
}
$("photo-file").addEventListener("cancel", donePicking);

$("photo-file").addEventListener("change", (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (files.length && photoTarget) sortOrAdd(photoTarget, files).finally(donePicking);
  else donePicking();
});

async function addPhotosTo(tray, files) {
  addingPhotos++;
  fitDraft();
  let unreadable = 0;
  const id = editingId, gone = () => tray === editPhotos && (editingId !== id || !$("editor").open); // 読み込む間に閉じたり、別の日記を開いたりしたか
  try {
    for (const file of files) {
      try {
        const photo = await addPhoto(file);
        if (gone()) break;
        tray.set([...tray.list, photo]);
      } catch (err) {
        if (err?.name === "UnreadablePhoto") { unreadable++; continue; }
        saveFailed(err);
        break;
      }
    }
  } finally { addingPhotos--; }
  fitDraft();
  if (unreadable) toast(`${unreadable}枚は、この端末では読み込めない形式でした。`);
}

let viewerUrls = [];
let viewerWatch = null;
let viewerAt = null; // めくって、開いたのとは別の写真を見ているとき、その id
const resetZoom = photoZoom($("viewer-track"));
pullToClose($("viewer"), $("viewer-track"));
// 見出しの無い小さな画面にも、同じつまみを付ける
for (const id of ["trip-editor", "spot-editor", "editor", "resume", "spent-sheet", "photo-menu"]) { const bar = el("div", "sheet-head bar"); bar.addEventListener("click", () => $(id).close()); $(id).prepend(bar); }
// 下から出る画面は、どれも下へ払って閉じる。写真を分ける画面だけは、入れる途中の写真があるので、ボタンで決めてもらう
for (const d of document.querySelectorAll("dialog:not(#viewer, #sorter)")) pullToClose(d, d, true);
for (const d of document.querySelectorAll("dialog.tall:not(#sorter, #search)")) floatGrip(d); // 「さがす」は、見出しがことばの欄なので要らない
// 上に見えている暗い所を押しても閉じる
for (const d of document.querySelectorAll("dialog:not(#viewer, #sorter, #resume)")) d.addEventListener("click", (e) => { if (e.target === d && e.clientY && e.clientY < d.getBoundingClientRect().top) d.close(); });

/** 同じ画面に並んでいる日記の写真を、上から順に [[日記, 何枚目], …]。1件の中だけで行き止まりにしないため */
function photosAround(b) {
  const box = b.closest("#timeline, #trip-days, #spot-days, #stars-panel, #year-body");
  if (!box) return undefined;
  const all = new Map(entries.map((e) => [e.id, e]));
  return [...box.querySelectorAll(".entry[data-id]")].flatMap((row) => { const e = all.get(row.dataset.id); return e ? e.photos.map((_, i) => [e, i]) : []; });
}
const NEAR_PHOTOS = 2;  // 見ている写真の前後、この枚数まで先に読み込む
const FRAMES = 14;      // 写真の枠を、前後にこの枚数ずつ用意しておく
const FAR_PHOTOS = 8;   // これより離れた写真は、手放して軽くする

/** run は、横にめくって続けて見られる写真の並び。渡さなければ、その日記の写真だけ。
    出すのは写真だけ。日記が見えていない所から開くときは linked にして、その日記へ行くボタンと星も出す */
async function openViewer(entry, index, run, linked = false) {
  $("viewer").classList.toggle("linked", linked);
  run ??= entry.photos.map((_, i) => [entry, i]);
  const photos = run.map(([e, i]) => e.photos[i]);
  index = Math.max(0, run.findIndex(([e, i]) => e.id === entry.id && i === index));
  const track = $("viewer-track");
  const images = []; // 枠は、見ている写真の近くの分だけ作る（何千枚も先に作ると、開くのが遅くなる）
  const urls = viewerUrls = [];
  const closed = () => urls !== viewerUrls;
  const loaded = new Set();
  const free = (i) => {
    const at = urls.indexOf(images[i].src);
    if (at >= 0) URL.revokeObjectURL(urls.splice(at, 1)[0]);
  };
  const show = (i, blob) => { free(i); const url = URL.createObjectURL(blob); urls.push(url); images[i].src = url; };
  const small = new Set(); // 小さい版しか無い写真
  const notes = new Map();
  let current = -1;
  const renderNote = () => {
    $("viewer-note").textContent = notes.get(current) ?? "";
    $("viewer-count").textContent = photos.length > 1 ? `${(current + 1).toLocaleString()} / ${photos.length.toLocaleString()}` : "";
  };
  /** 見ている写真だけ、大きい版をクラウドから取り寄せる */
  const enlarge = async (i) => {
    renderNote();
    if (i !== current || !small.delete(i)) return;
    notes.set(i, "大きい写真を取り寄せています…");
    renderNote();
    const { blob, reason } = await fetchFull(photos[i].id, true);
    if (closed()) return;
    if (blob) { show(i, blob); notes.delete(i); }
    else { notes.set(i, reason); small.add(i); } // ほかの写真を見てから戻ると、もう一度試す
    renderNote();
  };
  const load = async (i) => {
    if (!images[i] || loaded.has(i)) return;
    loaded.add(i);
    const photo = await db.get("photos", photos[i].id).catch(console.error);
    if (closed() || !loaded.has(i)) return;
    if (!photo) { notes.set(i, "この写真は、まだ届いていません。"); renderNote(); return; }
    show(i, photo.full ?? photo.thumb);
    if (!photo.full) { small.add(i); enlarge(i); }
  };
  /** i 枚目を見せる。星と行き先も、その写真の日記に合わせる */
  const turnTo = async (i) => {
    if (i === current) return;
    current = i;
    const e = entries.find((x) => x.id === run[i][0].id) ?? run[i][0];
    showStar($("viewer-star"), e);
    $("viewer-go").textContent = `${formatDate(e.date)} ${timeOf(e)}`;
    $("viewer-go").onclick = () => { $("viewer").close(); goToEntry(e); };
    viewerAt = i === index ? null : photos[i].id;
    markSeen(photos[i].id);
    grow(i);
    enlarge(i);
    for (const k of loaded) if (Math.abs(k - i) > FAR_PHOTOS) { free(k); images[k].removeAttribute("src"); loaded.delete(k); small.delete(k); notes.delete(k); }
    await load(i); // 見ている写真から先に読み込む
    for (let n = 1; n <= NEAR_PHOTOS && !closed() && i === current; n++) { await load(i + n); await load(i - n); }
  };
  viewerWatch = new IntersectionObserver((seen) => { for (const { isIntersecting, target } of seen) if (isIntersecting) turnTo(Number(target.dataset.at)); }, { root: track, threshold: 0.6 });
  // 枠をまだ作っていない前の分は、同じ幅の空きで取っておく（足しても、見ている写真の位置がずれない）
  const gap = el("span");
  let low = index, high = index; // 枠のある範囲
  const frames = (from, to) => Array.from({ length: to - from }, (_, k) => {
    const img = images[from + k] = el("img");
    img.alt = `写真${from + k + 1}`;
    img.dataset.at = from + k;
    viewerWatch.observe(img);
    return img;
  });
  function grow(at) {
    const from = Math.max(0, at - FRAMES), to = Math.min(photos.length, at + FRAMES + 1);
    if (to > high && (high - at <= FRAMES / 2 || to === photos.length)) { track.append(...frames(high, to)); high = to; }
    if (from < low && (at - low <= FRAMES / 2 || from === 0)) { gap.after(...frames(from, low)); low = from; gap.style.flex = `0 0 ${low * 100}%`; }
  }
  track.replaceChildren(gap);
  grow(index);
  $("viewer").showModal();
  track.scrollLeft = track.clientWidth * index;
  turnTo(index);
}
$("viewer").addEventListener("close", () => {
  resetZoom();
  viewerUrls.forEach((u) => URL.revokeObjectURL(u));
  viewerUrls = [];
  viewerWatch?.disconnect();
  $("viewer-track").replaceChildren();
  // めくって見ていた写真の所まで、後ろの一覧も動かしておく
  if (viewerAt) (frontPage() ?? $("timeline")).querySelector(`img[data-photo="${CSS.escape(viewerAt)}"]`)?.closest("button")?.scrollIntoView({ block: "nearest" });
  viewerAt = null;
});

/* ---------- 書く ---------- */

const draftPhotos = photoTray($("draft-photos"), () => {
  if (when?.taken && !draftPhotos.list.length) { when = clockNow(); renderWhen(); dropTakenToast(); } // 写真を外したら、いまの時刻に戻す
  if (!when && draftPhotos.list.length) { when = clockNow(); renderWhen(); } // ほかのアプリから写真だけ届いたとき
  tidyDraft();
  fitDraft();
  keepDraft();
});

// 記録する時刻。書き終えて送ったときではなく、入力欄を押したとき { day, time, at }。picked は自分で選び直した時刻、over はそれが文の時刻の代わりに選んだ「いま」だという印、taken は付けた写真を撮った { date, time }、chose は文の時刻を打った（時刻を選んだ）のがいつかを残した { time, day, now }
let when = null;
let waiting = false; // 続けて書けるように、送ったあとも書く形のまま待っているか。時刻は、次を打ち始めたときのものにする
const draftEmpty = () => !$("draft").value.trim() && !draftPhotos.list.length && !addingPhotos;
let draftStar = false; // 送る前に付けたお気に入りの星。送るか、何も書かずに閉じたら消える
function setDraftStar(on) {
  draftStar = on;
  $("draft-star").setAttribute("aria-pressed", on);
}
/** 写真を選んでいる間は、欄が閉じても星を残す */
const dropDraftStar = () => { if (draftStar && draftEmpty() && !choosing && !nearby && !$("sorter").open) setDraftStar(false) };
const clockNow = () => ({ day: todayKey(), time: nowTime(), at: Date.now(), on: selected }); // on は、開いていた日

/** 今日を開いたまま日付が変わっていたら、今日へ進めて true を返す（ほかの日を見ていたときはそのまま） */
function followToday() {
  const from = lastToday, today = todayKey();
  lastToday = today;
  if (today === from || selected !== from) return false;
  selected = today;
  if (when?.on === from) when.on = today;
  return true;
}
/** 書くときに呼ぶ。開いたまま0時を過ぎて書いた日記が、前の日の0時台に入らないようにする。読んでいるだけのときは、勝手にめくらない */
function turnPage() {
  if (!followToday()) return;
  render();
  toLatest();
}

/** 日付が変わったあとの夜中に「23:50 到着」と書いたら、前の日の夜のこと */
const nightOf = (day, now, time) => (now < "04:00" && time >= "18:00" ? addDays(day, -1) : day);
/** 文の先頭の時刻が変わったら、それを打ったのがいつかを残す。書きかけを次の日に送っても、打った日の時刻として扱えるように */
function noteChosen(time = leadingTime($("draft").value)) {
  if (when && time !== (when.chose?.time ?? null)) when.chose = time ? { time, day: todayKey(), now: nowTime() } : undefined;
}
/** いまの下書きが入る日と時刻。自分で選んだ時刻、文の先頭に書いた時刻、入力欄を押した時刻の順に使う */
function draftPlace() {
  const w = when ?? clockNow();
  const chosen = w.picked ?? leadingTime($("draft").value);
  if (w.taken) return { date: chosen ? nightOf(w.taken.date, w.taken.time, chosen) : w.taken.date, time: chosen ?? w.taken.time };
  const time = chosen ?? w.time, on = w.on ?? selected; // 書いたあとで別の日を開いて読んでいても、書き始めた日に入れる
  if (on !== todayKey()) return { date: on, time };
  if (!chosen) return { date: w.day, time };
  const { day, now } = w.chose?.time === chosen ? w.chose : { day: w.day, now: w.time };
  // 前の日から書いていて、打ったときより先の時刻なら、書き始めた日のこと
  return { date: w.day < day && chosen > now ? w.day : nightOf(day, now, chosen), time };
}

const APART = 10; // 文に書いた時刻といまが、この分数より離れていたら、どちらで残すかを選べるようにする
/**
 * 「13:10〜サッカーを見た」のように、終わってから書いた文は、書いた時刻に並べたいときと、いまの所に並べたいときがある。
 * 書き方だけでは見分けられない（「19:00〜夜ご飯」は書いた時刻に並べたい）ので、選んでいないほうを { time, now } で返し、ボタンに出す。
 * 前の日に書き足すときは、いまの時刻に意味がないので出さない
 */
function otherTime() {
  const written = leadingTime($("draft").value);
  if (!when || !written || when.taken) return null;
  if (when.over) return { time: written };
  const { date } = draftPlace(), now = nowTime();
  if (when.picked || date !== todayKey() || Math.abs(minutesOf({ date, time: written }) - minutesOf({ date, time: now })) <= APART) return null;
  return { time: now, now: true };
}

/** 書く欄の道具を使っているか。同じ帯に並ぶ「さがす」などは含めない */
function usingDraft() {
  const box = document.activeElement;
  return $("composer").contains(box) && !box.closest(folded ? ".quick, #way-back, #draft-more, #send" : ".quick, #way-back, #draft-more");
}
let folded = false; // キーボードを閉じて、書きかけの文を1行の帯にたたんでいるか。写真は、たたむと見えなくなるので広げたままにする
/** fold は、欄を離れきったと分かっているときだけ渡す。欄から欄へ移る途中でたたむと、移る先が隠れてしまう */
function renderWhen(fold = false) {
  const text = $("draft").value.trim();
  folded = (folded || fold) && !typos.length && !!when && !!text && !draftPhotos.list.length && !addingPhotos && !choosing && !nearby && !$("sorter").open && !usingDraft();
  $("draft-when").hidden = !when;
  $("composer").classList.toggle("writing", !!when && !folded);
  $("composer").classList.toggle("folded", folded);
  // ほかの日を開いているときに押すと、その日に入ってしまう。広げて、入る日を見てから送ってもらう
  $("composer").classList.toggle("away", folded && (when.on ?? selected) !== selected);
  // 時刻を自分で直してあれば、見えないまま送らないように、帯にも出す
  $("draft-more").replaceChildren(...(folded ? [draftStar ? el("i", "", "★") : "", when.picked ? el("small", "", draftPlace().time) : "", text.replace(/\s+/g, " ").slice(0, 80)] : []));
  $("draft-more").setAttribute("aria-label", `書きかけの続きを書く${draftStar ? "（お気に入り）" : ""}`);
  showWay();
  showAmounts();
  if (!when) return;
  const { date, time } = draftPlace();
  const apart = date !== selected, d = fromKey(date);
  $("draft-date").textContent = !apart ? "" : `${date.slice(0, 4) === selected.slice(0, 4) ? "" : `${d.getFullYear()}/`}${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]})`; // 1段に収まるように、短い形で
  if (document.activeElement !== $("draft-time")) $("draft-time").value = time; // 打っている途中の数字は書き換えない
  const other = otherTime();
  const label = !other ? "いま" : `${other.now ? "いま" : "文の"} ${other.time}`;
  $("draft-when").classList.toggle("two", !!other || apart);
  $("draft-when").classList.toggle("apart", apart);
  $("when-now").textContent = label;
  $("when-now").setAttribute("aria-label", other ? `${label} の時刻にする` : "いまの時刻にする");
  $("when-now").hidden = !other && date === selected && time === nowTime(); // 押しても変わらない間は出さない
}

/** 書き始め。まだ何も書いていなければ、押し直すたびにその時刻にする */
function startWriting() {
  choosing = waiting = false;
  clearTimeout(leaving); // 閉じてすぐ押し直したとき
  turnPage();
  if (!when) {
    dropDraftStar();
    // 新しい順のときは、上にある新しい日記を見せる（だいぶ下まで読み進めていたときは、そのまま）
    if (newestFirst && $("timeline").scrollTop < $("timeline").clientHeight / 2) $("timeline").scrollTop = 0;
  }
  if (!when || (draftEmpty() && (!when.picked || when.over))) when = clockNow();
  when.on = selected;
  renderWhen();
}
function stopWriting() {
  when = null;
  waiting = false;
  dropDraftStar();
  renderWhen();
  fitDraft();
}
/** 欄を離れていたら、「さがす」「ふりかえり」の並ぶ1行の帯へ戻す。何も書いていなければ片付け、書きかけの文はたたむ。写真を選んでいる間は残す */
function tidyDraft() {
  if (!when) return dropDraftStar();
  if (draftEmpty() && !choosing && !nearby && !$("sorter").open && !usingDraft()) stopWriting();
  else renderWhen(true);
}
/** 書く欄に入る。from と to は、文の中のどこから続けるか */
function enterDraft(from = $("draft").value.length, to = from) {
  const t = $("draft");
  $("composer").classList.remove("folded"); // 隠れている欄には入れないので、先に広げる
  $("composer").classList.add("writing");
  t.focus();
  t.setSelectionRange(from, to);
  fitDraft();
}
$("draft-more").addEventListener("click", () => enterDraft($("draft").selectionStart, $("draft").selectionEnd)); // 前に書いていた所から続ける
window.addEventListener("focus", () => setTimeout(tidyDraft)); // ほかのアプリや、写真を選ぶ画面から戻ったとき
function pickTime(time) {
  when = { ...(when ?? clockNow()), picked: time, over: false };
  noteChosen(time);
  dropTakenToast();
  renderWhen();
  keepDraft();
}

$("draft").addEventListener("focus", startWriting);
$("draft").addEventListener("click", startWriting);
$("composer").addEventListener("focusout", (e) => {
  if ($("composer").contains(e.relatedTarget)) return;
  // ATOK などの「×」や、iPad の閉じるキーは、画面ごと入力をやめる（hasFocus が false になる）。ほかのアプリへ移ったときと見分けが付かないので、
  // 少し待ってから、欄に残っているかどうかだけで決める。時刻の欄やボタンを押して離れたときも、それが済むまで待てる
  if (draftEmpty() && !nearby && document.hasFocus()) stopWriting();
  else setTimeout(tidyDraft, 80);
});

/* 時刻の欄。押したらその場で数字を打つ（「1305」「905」「13:05」のどれでもよい） */
const timeBox = $("draft-time");
let timeBefore = "";
let justFocused = false;
timeBox.addEventListener("focus", () => { timeBefore = timeBox.value; justFocused = true; timeBox.select(); });
// 押して入ったときは全部選んで、そのまま打ち直せるようにする。もう一度押せば、直したい数字の所に入れる
timeBox.addEventListener("click", () => { if (justFocused) timeBox.select(); justFocused = false; });
timeBox.addEventListener("input", () => {
  justFocused = false;
  const typed = timeBox.value.normalize("NFKC");
  const time = typedTime(typed);
  if (/^\d{4}$/.test(typed) && time) timeBox.value = time;
  timeBox.setAttribute("aria-invalid", typed.length >= 4 && !time);
  if (time && typed.length >= 4) pickTime(time);
});
/** 打ち終えた時刻を使う。時刻として読めなければ、前の時刻に戻す */
function takeTypedTime() {
  const text = timeBox.value.trim();
  const time = typedTime(text.normalize("NFKC"));
  timeBox.removeAttribute("aria-invalid");
  if (time && time !== draftPlace().time) pickTime(time);
  if (!time && text) toast("時刻は「1305」や「13:05」のように入れてください。");
}
timeBox.addEventListener("blur", () => { if (timeBox.value !== timeBefore) takeTypedTime(); renderWhen(); if (when) timeBox.value = draftPlace().time; });
timeBox.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  e.preventDefault(); // 日記を送らずに、文章へ戻る
  $("draft").focus();
});
$("when-now").addEventListener("click", () => {
  turnPage();
  const other = otherTime();
  if (other && !other.now) when = { ...when, picked: undefined, over: false }; // 文に書いた時刻へ戻す
  else {
    when = clockNow();
    if (leadingTime($("draft").value)) Object.assign(when, { picked: when.time, over: !!other });
  }
  timeBox.value = timeBefore = draftPlace().time;
  timeBox.removeAttribute("aria-invalid");
  renderWhen();
  keepDraft();
});
keepKeyboard($("when-now"));
/** 分が変わったら、すぐに時刻の行へ映す（「いま」は、記録する時刻がいまとずれたときに出す） */
function onMinute() {
  setTimeout(onMinute, 60050 - Date.now() % 60000);
  if (!when || document.hidden) return;
  turnPage();
  if (waiting && draftEmpty() && !when.picked) when = clockNow();
  renderWhen();
}
onMinute();

/**
 * 書く欄は、文に合わせて伸びる。キーボードの上に見えている所いっぱいまで来たら、書き終えた行から上へ隠れていく。
 * （iPhone では 40vh などの決まった高さだと、キーボードの裏まで伸びてしまうので、実際に空いている高さを測る）
 */
function fitDraft() {
  if (folded) { $("send").disabled = false; return; }
  const t = $("draft"), at = t.scrollTop;
  t.style.height = "auto";
  const need = t.scrollHeight;
  const list = getComputedStyle($("timeline")); // 一覧は、余白の分までは縮まない
  const head = document.querySelector("header").offsetHeight + $("update").offsetHeight + parseFloat(list.paddingTop) + parseFloat(list.paddingBottom);
  // 打ち間違いの候補は、書く欄の1行と「↑」が残る高さまで。それより多いときは、この欄の中で送って見る
  const box = $("draft-typos"), near = $("draft-nearby");
  near.style.maxHeight = "0px"; // 近くの場所の一覧は、ほかのものが決まってから、残った所に出す
  box.style.maxHeight = "none";
  box.style.maxHeight = `${Math.max(72, $("app").clientHeight - head - 48 - ($("composer").offsetHeight - t.offsetHeight - box.offsetHeight))}px`;
  near.style.maxHeight = `${Math.max(150, Math.min(460, $("app").clientHeight - head - Math.min(need, 96) - ($("composer").offsetHeight - t.offsetHeight)))}px`;
  const others = $("composer").offsetHeight - t.offsetHeight; // 時刻・写真・候補などの高さ
  const room = Math.max(48, $("app").clientHeight - head - others);
  t.style.height = `${Math.min(need, room)}px`;
  $("send").disabled = addingPhotos > 0 || (!t.value.trim() && !draftPhotos.list.length);
  t.scrollTop = at;
  showCaret(t);
}

/** 書いている行を、欄の中の見える所へ送る。文の途中を直しているときも同じ */
const mirror = el("div");
Object.assign(mirror.style, { position: "absolute", top: 0, left: 0, visibility: "hidden", boxSizing: "border-box", whiteSpace: "pre-wrap", overflowWrap: "break-word", pointerEvents: "none" });
mirror.setAttribute("aria-hidden", "true");
function showCaret(t) {
  if (document.activeElement !== t || t.scrollHeight <= t.clientHeight + 1) return;
  const look = getComputedStyle(t);
  for (const k of ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "wordBreak", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) mirror.style[k] = look[k];
  mirror.style.width = `${t.clientWidth}px`;
  const mark = el("span", "", "​"); // 幅の無い印。行の終わりちょうどでも、次の行へ送られない
  mirror.replaceChildren(t.value.slice(0, t.selectionEnd), mark);
  document.body.append(mirror);
  const line = parseFloat(look.lineHeight), y = mark.offsetTop;
  mirror.remove();
  // 前後の行も少し見えるように、余裕を持たせる
  if (y + line * 1.6 > t.scrollTop + t.clientHeight) t.scrollTop = y + line * 1.6 - t.clientHeight;
  else if (y - line * 0.6 < t.scrollTop) t.scrollTop = Math.max(0, y - line * 0.6);
}

/** 日記を直す画面の本文も同じ。見えている所いっぱいまで伸びる */
function fitEdit() {
  const t = $("edit-text"), box = $("editor");
  if (!box.open) return;
  const at = t.scrollTop;
  t.style.height = "0px";
  const need = t.scrollHeight, others = box.scrollHeight - t.offsetHeight;
  const most = editRoom() - others;
  t.style.height = `${Math.max(96, Math.min(Math.max(need, 132), most))}px`;
  t.scrollTop = at;
  showCaret(t);
}
const editRoom = () => {
  const vv = window.visualViewport;
  const safe = parseFloat(getComputedStyle(document.querySelector("header")).paddingTop) || 0;
  return (vv?.height ?? innerHeight) - safe - 12;
};
for (const type of ["focus", "blur"]) $("draft").addEventListener(type, () => setTimeout(fitDraft));
$("draft-hide").addEventListener("click", () => $("draft").blur());
$("edit-hide").addEventListener("click", () => $("edit-text").blur());
keepKeyboard($("draft-hide"), $("edit-hide"));

// 写真を選んでいる間などに Android がアプリを終わらせても、書きかけが残るようにする
function keepDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, $("draft").value);
    localStorage.setItem(DRAFT_PHOTOS_KEY, JSON.stringify(draftPhotos.list));
    localStorage.setItem(DRAFT_WHEN_KEY, JSON.stringify(draftEmpty() ? null : when));
    localStorage.setItem(DRAFT_STAR_KEY, draftStar && !draftEmpty() ? "1" : "");
  } catch { /* 下書きは残せなくても書ける */ }
}

$("draft").addEventListener("input", () => {
  turnPage();
  if (!when || (waiting && !when.picked)) when = clockNow();
  waiting = false;
  if (!when.picked) noteChosen();
  renderTypos();
  renderWhen();
  fitDraft();
  keepDraft();
  if (document.activeElement !== $("draft")) setTimeout(tidyDraft, 80); // 離れたあとに、変換中の文字が決まったとき
});

$("draft").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) $("composer").requestSubmit();
});

const draftGuard = guard($("draft"), $("draft-rescue"), DRAFT_LOST_KEY);

keepKeyboard($("send"), $("add-photo"), $("add-place"), $("draft-star"), $("add-poop"));
// 書く欄のまわりのすき間や、まだ押せない「↑」を押しても、キーボードを閉じない
for (const type of ["touchend", "mousedown"]) $("composer").addEventListener(type, (e) => {
  if (usingDraft() && e.cancelable && !e.target.closest("button, input, textarea, label")) e.preventDefault();
}, { passive: false });
$("draft-star").addEventListener("click", () => { setDraftStar(!draftStar); keepDraft(); });
$("add-photo").addEventListener("click", () => { startWriting(); pickPhotos(draftPhotos); });
// 書いている所に💩を入れ、キーボードは閉じずに、続きを書けるようにする
let composing = false; // かな漢字の変換中か
for (const box of [$("draft"), $("edit-text"), $("topic-text")]) {
  box.addEventListener("compositionstart", () => { composing = true; });
  box.addEventListener("compositionend", () => { composing = false; });
}
/**
 * 変換中のまま文を書き替えると、iPhone ではキーボードの控えとずれて、続きの文字が入らなくなる。いったん離れて確定させる。
 * 離れると、iPhone は自分で欄へ戻してから確定する。かかる時間はまちまちなので、確定の知らせが来るまで待つ（戻らないときは、こちらで戻す）
 */
async function settleWords() {
  if (!composing) return false;
  const box = document.activeElement, pause = (ms) => new Promise((r) => setTimeout(r, ms));
  let over = false;
  const settled = new Promise((r) => box.addEventListener("compositionend", () => { over = true; r(); }, { once: true }));
  box.blur();
  await pause(40);
  if (!over) { box.focus(); await Promise.race([settled, pause(300)]); await pause(0); }
  composing = false;
  return true;
}
const putPoop = () => putWords(POOP);
function putWords(words) {
  const t = $("draft");
  t.setRangeText(words, t.selectionStart, t.selectionEnd, "end");
  const at = t.selectionEnd;
  t.dispatchEvent(new Event("input", { bubbles: true }));
  enterDraft(at);
}
$("add-poop").addEventListener("click", async () => { await settleWords(); putPoop(); });

/** 💩を入れた直後だけ、量の候補を出す。選ばずに、そのまま書き続けてもよい */
$("draft-amount").append(...[1, 2, 3, 0].map((a) => {
  const words = a ? AMOUNTS[a] : "出なかった", b = button("", words, () => putWords(words));
  if (a) b.append(poopMark(a));
  b.append(words);
  return b;
}));
keepKeyboard(...$("draft-amount").children);
function showAmounts() {
  const t = $("draft"), at = t.selectionEnd;
  $("draft-amount").hidden = !when || folded || !t.value.slice(0, at).endsWith(POOP) || !!t.value.slice(at).trim();
}

/* 近くの場所の名前を、書いている所に入れる。一覧は書く欄の上に出し、キーボードは閉じない */
const NEARBY_TROUBLE = {
  none: "この端末では、いまいる場所が分かりません。",
  denied: "位置情報が許可されていません。端末かブラウザの設定で、「にっき」の位置情報を許可してください。",
  lost: "いまいる場所が分かりませんでした。空の見える所で、もう一度お試しください。",
  offline: "圏外なので探せません。つながったら、もう一度お試しください。",
  busy: "地図のサービスが混んでいるようです。少し待って、もう一度お試しください。",
};
function closeNearby() {
  if (!nearby) return;
  nearby.stop.abort();
  nearby = null;
  $("draft-nearby").hidden = true;
  $("draft-nearby").replaceChildren();
  $("add-place").setAttribute("aria-expanded", "false");
  fitDraft();
  setTimeout(tidyDraft); // キーボードを閉じてから一覧を消したとき
}
let nearbyDrawn = 0; // 一覧の並びが最後に変わった時刻
function drawNearby(say, ...rows) {
  const head = el("div", "near-head"), close = button("icon", "近くの場所を閉じる", closeNearby);
  close.innerHTML = CROSS;
  const words = el("p", "", say);
  words.setAttribute("role", "status");
  head.append(words, close);
  const box = $("draft-nearby");
  const top = nearby.shown && rows.length ? box.scrollTop : 0; // 見ている途中で増えたときは、位置を保つ
  box.replaceChildren(head, ...rows, el("small", "", "地図 © OpenStreetMap の協力者、All The Places、Overture Maps。送るのは今の場所だけで、日記の文は送りません"));
  keepKeyboard(...box.querySelectorAll("button"));
  box.hidden = false;
  box.scrollTop = top;
  nearbyDrawn = performance.now();
  fitDraft();
}
async function takeNearby(name) {
  if (performance.now() - nearbyDrawn < 350) return; // 並びが変わった直後は、別の店を押してしまうので受け付けない
  await settleWords();
  const t = $("draft");
  t.setRangeText(name, t.selectionStart, t.selectionEnd, "end");
  const at = t.selectionEnd;
  t.dispatchEvent(new Event("input", { bubbles: true }));
  closeNearby();
  enterDraft(at);
}
function wideButton(text, onClick) {
  const b = button("near-more", "", onClick);
  b.textContent = text;
  return b;
}
async function openNearby(step = 0, here = null) {
  nearby?.stop.abort();
  const mine = nearby = { stop: new AbortController() };
  $("add-place").setAttribute("aria-expanded", "true");
  drawNearby(here ? "もっと広く探しています…" : "いまいる場所を調べています…");
  try {
    if (!here) {
      openPlaces().catch(() => {}); // 測位を待つ間に、目次だけ読んでおく
      here = await locate();
      if (nearby !== mine) return;
      drawNearby("近くの場所を探しています…");
    }
    const rough = here.rough > 200 ? `。位置が${farText(here.rough)}ほどずれているかもしれません` : "";
    let shown = "";
    const show = (list, say, ...more) => {
      const now = list.map(({ name, kind, far }) => [name, kind, farText(far)].join("・")).join("\n");
      const head = $("draft-nearby").querySelector(".near-head p");
      if (now === shown && !more.length) { head.textContent = say + rough; return; } // 並びが同じなら、描き直さない
      shown = now;
      drawNearby(say + rough, ...list.map(({ name, kind, far }) => {
        const b = button("near", "", () => takeNearby(name));
        b.append(el("span", "", name), el("small", "", [kind, farText(far)].filter(Boolean).join("・")));
        return b;
      }), ...more);
      mine.shown = true;
    };
    const { list, step: at, only, full } = await findNearby(here, step, mine.stop.signal, (some) => { if (nearby === mine) show(some, `近くの場所 ${some.length}件。まだ探しています…`); });
    if (nearby !== mine) return;
    const reach = farText(REACH[at]);
    if (only) {
      show(list, `${only === "offline" ? "圏外なので" : "地図のサービスが混んでいるので"}、一部だけ出しています（${reach}まで）`, wideButton("もう一度探す", () => openNearby(step, here)));
      return;
    }
    const wider = at < REACH.length - 1 ? [wideButton(full ? "もっと遠くまで出す" : `もっと広く探す（${farText(REACH[at + 1])}まで）`, () => openNearby(at + 1, here))] : [];
    show(list, list.length ? `近くの場所 ${list.length}件（${full ? "近い順" : `${reach}まで`}）` : `${reach}までに、名前の分かる場所がありませんでした`, ...wider);
  } catch (err) {
    if (nearby !== mine) return;
    if (!err.why) console.error(err);
    drawNearby(NEARBY_TROUBLE[err.why] ?? NEARBY_TROUBLE.busy, wideButton("もう一度探す", () => openNearby(step, here)));
  }
}
$("add-place").addEventListener("click", () => { if (nearby) closeNearby(); else openNearby(); });

/* 打ち間違いかもしれない所を、送る前に知らせる。「直す」「無視する」を選んだあと、文を確かめて、もう一度「↑」で送る */
let typos = [];       // 出している候補 [{ from, to }]
let lookedAt = null;  // もう調べた文。この文のまま「↑」を押したら送る（候補を残したまま送ってもよい）
let askedAt = 0;      // 候補を出した時刻
let made = [];        // この文で「直す」を押したもの。送るときに、その日記の fixes へ残す
// 「直す」「無視する」の記録は「なおし」と共通。無視は skips（前の版の「なおし」のものは fixes の kept）、直しは fixes の done から読む
let ignoredFrom = [];
function ignored() {
  const [e, n, s] = ignoredFrom;
  if (e !== entries || n !== entries.length || s !== skips) ignoredFrom = [entries, entries.length, skips, [...new Set([...skips.map((x) => x.core), ...entries.flatMap((x) => (x.fixes ?? []).filter((f) => f.kept).map(typoCheck.coreOf))])]];
  return ignoredFrom[3];
}
const APPLE = /Apple/.test(navigator.vendor ?? "");
const learned = () => entries.flatMap((e) => (e.fixes ?? []).filter((f) => !f.kept).map((f) => (f.done ? f : typoCheck.wide(f, e.text))));
/** その言葉を、送る前にも「なおし」にも、もう出さない */
async function ignoreWord(f) {
  const word = f.from, core = typoCheck.coreOf(f), id = `skip:${core}`;
  const skip = { id, word, core, updatedAt: stamp(skips.find((s) => s.id === id)) };
  if (!(await attempt(() => db.put("skips", skip)))) return false;
  skips = merge(skips, [skip]);
  typos = typos.filter((x) => !typoCheck.isSkipped($("draft").value, x, [core]));
  toast(`「${word}」は今後提案しません`, "元に戻す", async () => {
    if (!(await attempt(() => db.remove("skips", id)))) return;
    skips = skips.filter((s) => s.id !== id);
    renderFixes();
  });
  return true;
}

function renderTypos(note = "") {
  typos = typos.filter((f) => $("draft").value.includes(f.from)); // 自分で書き直した所は消す
  drawTypos($("draft-typos"), typos, note, skipTypo, fixTypo);
}
/** 候補を並べる。書く欄と、日記を直す画面で使う */
function drawTypos(box, list, note, onSkip, onFix) {
  box.hidden = !list.length && !note;
  box.classList.toggle("many", list.length > 1);
  box.replaceChildren(...(list.length > 1 ? [el("p", "ask", `打ち間違いではありませんか？（${list.length}か所）`)] : []), ...list.map((f) => {
    const row = el("div", "typo"), say = el("p");
    if (list.length > 1) say.append(el("del", "", f.from), " → ", el("ins", "", f.to)); // いくつもあるときは短く並べて、キーボードが出ていても全部見えるように
    else say.append("「", el("del", "", f.from), "」は「", el("ins", "", f.to), "」ではありませんか？");
    const skip = button("", `「${f.from}」を、今後も提案しない`, () => onSkip(f));
    skip.textContent = "無視する";
    const fix = button("fix-it", `「${f.from}」を「${f.to}」に直す`, () => onFix(f));
    fix.textContent = "直す";
    keepKeyboard(skip, fix);
    row.append(say, skip, fix);
    return row;
  }), ...(note && !list.length ? [el("p", "note", note)] : []));
}
/** 候補を1つ片付けたあと。まだ送らず、文を見てもらう */
function settleTypos(note) {
  lookedAt = $("draft").value;
  renderTypos(note);
  renderWhen();
  fitDraft();
  keepDraft();
}
/** 文の中の、まだ無視していない打ち間違い。調べられないときは無いことにして、そのまま送る */
function typosIn(text) {
  let found = [];
  try { found = typoCheck.findTypos(text, entries, savedSpots.filter((s) => !s.hidden).flatMap((s) => [s.name, ...s.aliases]), learned()); } catch (err) { console.error(err); }
  const words = found.length ? ignored() : [];
  return found.filter((f) => !typoCheck.isSkipped(text, f, words));
}
/** 見つけた所。「まだたくさんある、最高だた」の「だた」のように、同じ文字が正しい言葉の中にもあるので、先頭から探さない。候補を出したあとに書き足していれば、いちばん近い所 */
function placeOfTypo(f, text) {
  let best = -1;
  for (let i = text.indexOf(f.from); i >= 0; i = text.indexOf(f.from, i + 1)) if (best < 0 || Math.abs(i - f.at) < Math.abs(best - f.at)) best = i;
  return best;
}
async function fixTypo(f) {
  await settleWords();
  const t = $("draft"), at = placeOfTypo(f, t.value);
  if (at < 0) return;
  made.push(typoCheck.wide(f, t.value, at));
  t.setRangeText(f.to, at, at + f.from.length, "end");
  const left = new Set(typos.filter((x) => x !== f).map((x) => x.from).concat(f.from));
  typos = typosIn(t.value).filter((x) => left.has(x.from)); // 出していた候補の残りと、同じ間違いのもう1か所
  draftGuard.start(t.value, { forget: false });
  settleTypos("直しました。文を確かめて「↑」で送れます");
}
async function skipTypo(f) {
  if (await ignoreWord(f)) settleTypos("そのままにしました。「↑」で送れます");
}
/** 送ってよければ true。候補が見つかったら出して false を返す */
function lookOver(raw) {
  if (typos.length && Date.now() - askedAt < 700) return false; // 続けて2回押したときに、読む前に送らない
  if (raw === lookedAt || !raw.trim()) return true;
  lookedAt = raw;
  typos = typosIn(raw);
  if (!typos.length) return true;
  askedAt = Date.now();
  renderTypos();
  renderWhen();
  fitDraft();
  return false;
}

let sending = false;
$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (APPLE && await settleWords()) enterDraft(); // 確定せずに送っても、次の日記を続けて打てるように
  const raw = $("draft").value;
  const text = raw.trim();
  const photos = draftPhotos.list;
  if ((!text && !photos.length) || sending || addingPhotos || !lookOver(raw)) return;
  turnPage();
  if (document.activeElement === timeBox && timeBox.value !== timeBefore) takeTypedTime();
  sending = true;
  const now = Date.now();
  const tagged = takeTags(text);
  const added = tagged.names.map(newSpot);
  const place = draftPlace(), taken = when?.taken?.time === place.time;
  const did = made.filter((f) => tagged.text.includes(f.to)).map((f) => ({ ...f, done: true }));
  const entry = { id: newId(), date: place.date, ...chosenTime(place.time, tagged.text), text: tagged.text, photos: framed(tagged.text, photos), ...(draftStar && { star: true }), ...(did.length && { fixes: did }), createdAt: now, updatedAt: now };
  const refill = (words) => { $("draft").value = words; draftGuard.start(words); };
  refill(""); // 残し終えるのを待つ間に打った字が、前の文の続きにならないように、先に空ける
  const ok = await attempt(() => db.putAll({ entries: [entry], spots: added }));
  sending = false;
  if (!ok) { refill(raw + $("draft").value); fitDraft(); keepDraft(); return; }
  entries.push(entry);
  closeNearby();
  dropTakenToast();
  typos = [];
  made = [];
  lookedAt = null;
  renderTypos();
  draftPhotos.set(draftPhotos.list.filter((p) => !photos.includes(p)));
  waiting = draftEmpty() && usingDraft(); // キーボードが出ている間は、書く形のまま
  when = waiting || !draftEmpty() ? clockNow() : null;
  setDraftStar(false);
  renderWhen();
  fitDraft();
  keepDraft();
  addSpots(added);
  render(entry.id);
  if (syncState.phase === "on" && navigator.onLine === false) toast("圏外なので、この端末に保存しました。つながったら送ります");
  announceSpots(entry, added);
  const see = entry.date !== selected && ["見る", () => goToDay(entry.date)];
  if (taken) toast(takenText(place, "記録しました"), ...(see || []));
  else if (see) toast(`${formatDate(entry.date)} ${entry.time} に入れました`, ...see);
  const [same, n] = fixSame(did);
  if (n) await changeEntries(same, `「なおし」にあった同じ打ち間違い${n}件も直しました`);
  askAgain(entry, added);
  navigator.storage?.persist?.().catch(() => {});
});

/* ---------- 写真を日記の枠の中に入れる ---------- */

// 写真を長押し → 「メッセージに埋め込む」 → 入れたい日記を押す
let held = null;    // メニューを出している写真 { photo, entry }（どちらも id）
let picking = null; // 入れる先を選んでいるとき { photo, entry, host }。host は選べる画面

onHold(".entry .photos button", (b) => {
  const entry = entries.find((x) => x.id === b.closest(".entry").dataset.id);
  const photo = entry?.photos.find((p) => p.id === b.querySelector("img").dataset.photo);
  if (!photo || picking) return;
  held = { photo: photo.id, entry: entry.id };
  $("photo-menu-image").replaceChildren(thumbImage(photo));
  $("photo-release").hidden = !photo.inside || !entry.text;
  // まとめを開いているときはそのまとめ、ふだんの画面では、その日が入っているまとめの表紙にできる
  const trip = $("trip").open ? trips.find((t) => t.id === tripId) : trips.find((t) => inTrip(t, entry));
  held.trip = trip?.id;
  $("photo-cover").hidden = !trip || trip.cover === photo.id;
  if (trip) $("photo-cover").querySelector("small").textContent = `「${trip.title}」の表紙に、この写真を使います`;
  $("photo-face").hidden = faceOf(entry.date)?.id === photo.id;
  $("photo-face").querySelector("small").textContent = `カレンダーの${dayText(entry.date)}に、この写真を出します`;
  $("photo-menu").showModal();
});
$("photo-menu").addEventListener("click", (e) => {
  if (e.target === $("photo-menu") && e.clientY < e.target.getBoundingClientRect().top) e.target.close();
});
$("photo-embed").addEventListener("click", () => { $("photo-menu").close(); startPicking(held); });
$("photo-cover").addEventListener("click", () => { $("photo-menu").close(); setCover(held.trip, held.photo); });
$("photo-release").addEventListener("click", () => { $("photo-menu").close(); movePhoto(held.photo, held.entry, held.entry, false); });

function startPicking(from) {
  const photo = entries.find((x) => x.id === from.entry)?.photos.find((p) => p.id === from.photo);
  if (!photo) return;
  document.activeElement?.blur(); // キーボードが出ていると、選べる所が狭くなる
  hideToast();
  picking = { ...from, host: frontPage() ?? $("app") };
  picking.host.classList.add("picking");
  $("pick").querySelector("span").replaceChildren(thumbImage(photo));
  (frontPage() ?? document.body).append($("pick"));
  $("pick").showPopover();
}
function stopPicking() {
  picking?.host.classList.remove("picking");
  picking = null;
  if ($("pick").matches(":popover-open")) $("pick").hidePopover();
}
$("pick").querySelector("button").addEventListener("click", stopPicking);
document.addEventListener("keydown", (e) => { if (picking && e.key === "Escape") { e.preventDefault(); stopPicking(); } });
for (const d of document.querySelectorAll("dialog")) d.addEventListener("close", () => { if (picking?.host === d) stopPicking(); });

// 選んでいる間は、日記のどこを押しても「ここに入れる」にする
document.addEventListener("click", (e) => {
  const row = picking?.host.contains(e.target) && e.target.closest(".entry");
  if (!row) return;
  e.preventDefault();
  e.stopPropagation();
  const to = entries.find((x) => x.id === row.dataset.id);
  if (!to?.text) return; // 写真だけの日記には、入れる枠がない
  const { photo, entry } = picking;
  stopPicking();
  movePhoto(photo, entry, to.id, true);
}, true);

/** 写真を to の日記へ移す。inside なら文と同じ枠の中、そうでなければ枠の下に出す */
async function movePhoto(photoId, fromId, toId, inside) {
  const [from, to] = [fromId, toId].map((id) => entries.find((x) => x.id === id));
  const photo = from?.photos.find((p) => p.id === photoId);
  if (!photo || !to) return toast("この写真か日記は、もうありません。");
  if (from === to && !!photo.inside === inside) return toast("この写真は、もうこの枠の中にあります。");
  const { id, w, h, taken } = photo;
  const moved = { id, w, h, ...(taken && { taken }), ...(inside && { inside }), ...(photo.face && from.date === to.date && { face: true }) };
  const next = from === to
    ? [{ ...to, photos: to.photos.map((p) => (p === photo ? moved : p)) }]
    : [{ ...to, photos: [...to.photos.filter((p) => p.id !== id), moved] }, { ...from, photos: from.photos.filter((p) => p !== photo) }];
  // 写真だけの日記から移すと、空になる。空の日記は残さない
  const gone = next.filter((e) => !e.text && !e.photos.length);
  const kept = next.filter((e) => !gone.includes(e)).map((e) => ({ ...e, updatedAt: stamp(e) }));
  if (!(await attempt(() => db.putAll({ entries: kept }, gone)))) return;
  entries = merge(entries.filter((e) => !gone.some((x) => x.id === e.id)), kept);
  refresh();
  showMoved(toId);
  const shot = inside && from !== to && shotTime(photo, from, to);
  toast(inside ? "枠の中に入れました" : "枠の外に出しました", "元に戻す", async () => {
    const now = (e) => entries.find((x) => x.id === e.id);
    if (kept.some((e) => now(e)?.updatedAt !== e.updatedAt)) return toast("そのあとに書き直されたので、元に戻せませんでした。");
    const back = (from === to ? [to] : [to, from]).map((e) => ({ ...e, updatedAt: stamp(now(e) ?? e) + 1 }));
    if (!(await attempt(() => db.putAll({ entries: back })))) return;
    entries = merge(entries, back);
    refresh();
  }, shot && [`${shot.known ? "撮影時刻" : "写真の時刻"}（${shot.date === to.date ? "" : `${shortDay(shot.date)} `}${shot.time}）にする`, () => moveTime(toId, shot)]);
}
const shortDay = (key) => key.slice(5).split("-").map(Number).join("/");
/**
 * 写真を入れた日記 to を直すなら、いつにするか。直すまでもなければ undefined。
 * 撮った日時を覚えていない前の写真は、写真だけの日記から移したときに限り、その日記の時刻を使う
 */
function shotTime(photo, from, to) {
  const [date, time] = photo.taken?.split(" ") ?? [];
  const shot = date ? { date, time, known: true } : !from.text && { date: from.date, time: from.time };
  if (!shot || to.timeSet || leadingTime(to.text)) return; // 自分で決めた時刻は、直すように勧めない
  if (minutesOf(shot) > minutesOf({ date: todayKey(), time: nowTime() }) + 1) return; // カメラの時計が進んでいる
  if (Math.abs(minutesOf(shot) - minutesOf(to)) > NEAR) return shot;
}
/** 日記を、写真を撮った日と時刻に移す */
async function moveTime(id, { date, time }) {
  const before = entries.find((e) => e.id === id);
  if (!before) return toast("この日記は、もうありません。");
  const put = async (e) => {
    if (!(await attempt(() => db.put("entries", e)))) return false;
    entries = merge(entries, [e]);
    refresh();
    showMoved(id);
    return true;
  };
  const after = { ...before, date, time, updatedAt: stamp(before) };
  if (!(await put(after))) return;
  const away = date !== before.date && !document.querySelector("dialog[open]");
  toast(date === before.date ? `${time}の日記にしました` : `${dayText(date)} ${time}に移しました`, "元に戻す", async () => {
    const now = entries.find((e) => e.id === id);
    if (now?.updatedAt !== after.updatedAt) return toast("そのあとに書き直されたので、元に戻せませんでした。");
    await put({ ...before, updatedAt: stamp(now) + 1 });
  }, away && ["見る", () => { goToDay(date); showMoved(id); }]);
}
function showMoved(id) {
  const row = (frontPage() ?? $("timeline")).querySelector(`.entry[data-id="${CSS.escape(id)}"]`);
  row?.classList.add("found");
  row?.scrollIntoView({ block: "nearest" });
}

/* ---------- 直す・消す ---------- */

const editPhotos = photoTray($("edit-photos"), () => keepEdit());
const editGuard = guard($("edit-text"), $("edit-rescue"));
let editFinished = true; // 保存か削除で閉じたか

const editState = () => JSON.stringify([$("edit-date").value, $("edit-time").value, $("edit-text").value, editPhotos.list.map((p) => p.id)]);
let editBefore = "";
let editWritten = null; // 本文の先頭にある時刻
let editing = null; // 直している日記の、開いたときの内容。直している間に、ほかの端末で消されたり直されたりしても、保存できるように

/* 直した文の打ち間違いも、保存する前に知らせる。前からあった所は「なおし」に任せて、ここでは出さない */
let editTypos = [], editLooked = null, editMade = []; // 書く欄の typos・lookedAt・made と同じ
function renderEditTypos(note = "") {
  editTypos = editTypos.filter((f) => $("edit-text").value.includes(f.from));
  drawTypos($("edit-typos"), editTypos, note, async (f) => {
    if (!(await ignoreWord(f))) return;
    editTypos = editTypos.filter((x) => typoCheck.coreOf(x) !== typoCheck.coreOf(f));
    settleEditTypos("そのままにしました。「保存」を押せます");
  }, async (f) => {
    await settleWords();
    const t = $("edit-text"), at = placeOfTypo(f, t.value);
    if (at < 0) return;
    editMade.push(typoCheck.wide(f, t.value, at));
    t.setRangeText(f.to, at, at + f.from.length, "end");
    const left = new Set(editTypos.filter((x) => x !== f).map((x) => x.from).concat(f.from));
    editTypos = typosIn(t.value).filter((x) => left.has(x.from));
    editGuard.start(t.value, { forget: false });
    settleEditTypos("直しました。文を確かめて「保存」を押せます");
  });
}
function settleEditTypos(note) {
  editLooked = $("edit-text").value;
  renderEditTypos(note);
  keepEdit();
  fitEdit();
}
/** 保存してよければ true。候補が見つかったら出して false を返す */
function lookOverEdit() {
  const raw = $("edit-text").value;
  if (editTypos.length && Date.now() - askedAt < 700) return false;
  if (raw === editLooked || raw === editing.text || !raw.trim()) return true;
  editLooked = raw;
  const before = new Set(typosIn(editing.text).map((f) => f.from));
  editTypos = typosIn(raw).filter((f) => !before.has(f.from));
  if (!editTypos.length) return true;
  askedAt = Date.now();
  renderEditTypos();
  fitEdit();
  $("edit-typos").scrollIntoView({ block: "nearest" });
  return false;
}

/** 直している間に、ほかの端末の直しが届いていたら合わせる。こちらで触っていない所は、届いたほうを使う。文を両方で直していたら、届いたほうを other で返す */
function joinEdit(mine, now) {
  if (!now || now.updatedAt === editing.updatedAt) return mine;
  const ids = (list) => list.map((p) => p.id), has = (list, p) => list.some((x) => x.id === p.id);
  const kept = { text: mine.text === editing.text.trim(), date: mine.date === editing.date, time: mine.time === timeOf(editing), photos: String(ids(mine.photos)) === String(ids(editing.photos)) };
  return {
    text: kept.text ? now.text : mine.text,
    date: kept.date ? now.date : mine.date,
    time: kept.time && (kept.text || timeOf(now) !== timeOf(editing)) ? timeOf(now) : mine.time,
    photos: kept.photos ? now.photos : [...mine.photos.filter((p) => has(now.photos, p) || !has(editing.photos, p)), ...now.photos.filter((p) => !has(editing.photos, p) && !has(mine.photos, p))],
    other: !kept.text && ![mine.text, editing.text].includes(now.text) ? now : null,
  };
}

function openEditor(entry, fresh = false) {
  const kept = !fresh && keptEdit();
  if (kept && kept.id === entry.id && [kept.text, kept.date].every((x) => typeof x === "string")) {
    // 前に保存せず閉じた続きがあれば、そこから。元の文から始めたいときは、知らせのボタンで戻せる
    resumeEdit(kept);
    if (editState() !== editBefore) toast("前に直しかけた続きです", "元の文に戻す", () => { editFinished = true; dropEdit(); $("editor").close(); openEditor(entries.find((x) => x.id === entry.id) ?? entry, true); });
    return;
  }
  editFinished = true; // 欄を入れ替える間に、前の直しかけの控えを消さない
  editingId = entry.id;
  editing = entry;
  $("edit-date").value = entry.date;
  $("edit-time").value = timeOf(entry);
  $("edit-sent").textContent = `${formatDate(toKey(new Date(entry.createdAt)))} ${toTime(new Date(entry.createdAt))} に送信`;
  $("edit-sent").hidden = toKey(new Date(entry.createdAt)) === entry.date && toTime(new Date(entry.createdAt)) === timeOf(entry); // 上の日付・時刻と同じなら、くり返さない
  editWritten = leadingTime(entry.text);
  $("edit-text").value = entry.text;
  editPhotos.set(entry.photos);
  [editTypos, editLooked, editMade] = [[], null, []];
  renderEditTypos();
  showStar($("edit-star"), entry);
  editBefore = editState();
  editFinished = false;
  editGuard.start(entry.text);
  $("editor").showModal();
  fitEdit();
}

/* 直しかけの内容。直している途中でアプリが終わっても、次に開いたときに戻せるように控えておく */
function keepEdit() {
  if (editFinished) return;
  try {
    if (editState() === editBefore) { if (keptEdit()?.id === editingId) dropEdit(); }
    else localStorage.setItem(EDIT_KEY, JSON.stringify({ id: editingId, date: $("edit-date").value, time: $("edit-time").value, text: $("edit-text").value, photos: editPhotos.list,
      base: (({ date, time, timeSet, text, photos, updatedAt }) => ({ date, time, timeSet, text, photos, updatedAt }))(editing) }));
  } catch { /* 控えられなくても直せる */ }
}
const dropEdit = () => { try { localStorage.removeItem(EDIT_KEY); } catch { /* 控えなし */ } };
const keptEdit = () => { try { return JSON.parse(localStorage.getItem(EDIT_KEY)); } catch { return null; } };
$("edit-form").addEventListener("input", () => { keepEdit(); fitEdit(); });
for (const type of ["focus", "blur"]) $("edit-text").addEventListener(type, () => setTimeout(fitEdit));

function resumeEdit(kept) {
  const entry = entries.find((x) => x.id === kept.id);
  if (!entry) return;
  openEditor(entry, true);
  if (kept.base) editing = { ...entry, ...kept.base }; // 直し始めたときの内容。そのあと、ほかの端末で直されているかもしれない
  $("edit-date").value = kept.date;
  $("edit-time").value = kept.time;
  $("edit-text").value = kept.text;
  editWritten = leadingTime(kept.text);
  editGuard.start(kept.text);
  editPhotos.set(kept.photos);
  keepEdit();
}
/** 開いたときに、保存していない直しかけが残っていれば知らせる */
function offerKeptEdit() {
  const kept = keptEdit();
  const entry = kept && entries.find((x) => x.id === kept.id);
  if (!entry) return kept && dropEdit();
  $("resume").querySelector("p").textContent = `「${(kept.text || entry.text).replace(/\s+/g, " ").trim().slice(0, 60)}」\n${formatDate(kept.date)} ${kept.time}`;
  $("resume").showModal();
}
$("resume-yes").addEventListener("click", () => { const kept = keptEdit(); $("resume").close(); if (kept) resumeEdit(kept); });
$("resume-no").addEventListener("click", () => { dropEdit(); $("resume").close(); });

// 先頭の時刻を書き直したら、時刻の欄も合わせる
$("edit-text").addEventListener("input", () => {
  const written = leadingTime($("edit-text").value);
  if (written && written !== editWritten) $("edit-time").value = written;
  editWritten = written;
  if (!$("edit-typos").hidden) renderEditTypos();
});
$("edit-add-photo").addEventListener("click", () => pickPhotos(editPhotos));

// YouTube のURLだけを貼ったら、あとから探せるように、題名も入れる（iPhone は共有からURLしか渡せない）
for (const box of [$("draft"), $("edit-text")]) {
  let typing = false; // 変換の途中か。途中で文を差し替えると、打っている文字が壊れる
  box.addEventListener("compositionstart", () => { typing = true; });
  box.addEventListener("compositionend", () => { typing = false; });
  box.addEventListener("paste", async (e) => {
    const pasted = (e.clipboardData?.getData("text") ?? "").trim(), [found] = urlsIn(pasted);
    if (!found?.movie || found.to - found.from !== pasted.length) return;
    const title = await movieTitle(found.movie);
    if (typing) await new Promise((done) => box.addEventListener("compositionend", () => setTimeout(done), { once: true }));
    const at = box.value.indexOf(pasted);
    if (!title || at < 0 || box.value.includes(title)) return; // 待つ間に、消したり送ったりした
    const words = `${at && box.value[at - 1] !== "\n" ? "\n" : ""}「${title}」\n`, caret = [box.selectionStart, box.selectionEnd].map((x) => (x > at ? x + words.length : x));
    box.value = box.value.slice(0, at) + words + box.value.slice(at);
    box.setSelectionRange(...caret);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

$("edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (addingPhotos) return toast("写真を読み込んでいます。少し待ってください。");
  const now = entries.find((x) => x.id === editingId);
  const before = now ?? editing;
  if (!$("edit-text").value.trim() && !editPhotos.list.length) return toast("中身が空です。消すときは「削除」を押してください。");
  if (!lookOverEdit()) return;
  const { text, photos, date, time, other } = joinEdit({ text: $("edit-text").value.trim(), photos: editPhotos.list, date: $("edit-date").value, time: $("edit-time").value.slice(0, 5) }, now);
  const tagged = takeTags(text);
  const added = tagged.names.map(newSpot);
  const did = editMade.filter((f) => tagged.text.includes(f.to)).map((f) => ({ ...f, done: true }));
  const { timeSet, ...rest } = before;
  const updated = { ...rest, date, ...chosenTime(time, tagged.text), text: tagged.text, photos: framed(tagged.text, photos, before), ...(did.length && { fixes: [...(rest.fixes ?? []), ...did] }), updatedAt: now ? stamp(now) : revived(before).updatedAt };
  if (!(await attempt(() => db.putAll({ entries: [updated], spots: added })))) return;
  entries = merge(entries, [updated]);
  editFinished = true;
  dropEdit();
  $("editor").close();
  addSpots(added);
  if (!document.querySelector("dialog[open]")) selected = updated.date;
  refresh();
  if (added.length) announceSpots(updated, added);
  const [same, n] = fixSame(did);
  if (n) await changeEntries(same, `「なおし」にあった同じ打ち間違い${n}件も直しました`);
  if (other) await keepOther(other);
});
/** 同じ日記を、ほかの端末でも直していたとき。こちらの文で保存したうえで、あちらの文も「最近消した日記」に残し、並べて残せるようにもする */
async function keepOther({ date, time, timeSet, text, createdAt }) {
  const copy = { id: newId(), date, time, ...(timeSet && { timeSet }), text, photos: [], createdAt, updatedAt: Date.now() };
  await db.keepGone(copy).catch(console.error);
  toast("この日記は、ほかの端末でも直されていました。\nこちらの文で保存し、あちらの文は「最近消した日記」に入れました", "両方並べて残す", async () => {
    const back = revived(copy);
    if (!(await attempt(() => db.put("entries", back)))) return;
    entries = merge(entries, [back]);
    refresh();
  });
}

$("edit-delete").addEventListener("click", async () => {
  const entry = entries.find((x) => x.id === editingId);
  if (!entry || !(await attempt(async () => { await db.keepGone(entry); await db.remove("entries", entry.id); }))) return;
  entries = entries.filter((x) => x.id !== entry.id);
  editFinished = true;
  dropEdit();
  $("editor").close();
  refresh();
  toast("削除しました", "元に戻す", async () => {
    const back = revived(entry);
    if (!(await attempt(() => db.put("entries", back)))) return;
    entries = merge(entries, [back]);
    refresh();
  });
});

/* ---------- 最近消した日記（この端末に30日） ---------- */

const GONE_DAYS = 30;
/** 消した日記（新しく消した順）。30日を過ぎたものと、もう戻っているものは除く */
async function goneEntries() {
  const alive = new Set(entries.map((e) => e.id)), all = await db.getAll("gone");
  const old = all.filter((x) => alive.has(x.id) || Date.now() - x.at > GONE_DAYS * 86400000);
  if (old.length) await db.dropGone(old.map((x) => x.id));
  return all.filter((x) => !old.includes(x)).sort((a, b) => b.at - a.at);
}
async function renderGone() {
  const list = await goneEntries();
  $("gone-brief").textContent = list.length ? `${list.length}件・${GONE_DAYS}日のあいだ戻せます` : `消してから${GONE_DAYS}日のあいだ、戻せます`;
  $("gone-list").replaceChildren(...(list.length ? list.map(({ entry, at }) => {
    const row = el("div", "gone"), box = el("div"), rest = GONE_DAYS - Math.floor((Date.now() - at) / 86400000);
    box.append(el("small", "", `${formatDate(entry.date)} ${timeOf(entry)}`), el("p", "", brief(entry.text) || `写真${entry.photos.length}枚`), el("small", "", `あと${rest}日`));
    const b = button("", `${formatDate(entry.date)} ${timeOf(entry)}の日記を戻す`, async () => {
      const back = revived(entry);
      if (!(await attempt(() => db.put("entries", back)))) return;
      entries = merge(entries, [back]);
      refresh();
      await renderGone();
      toast(`${dayText(entry.date)}に戻しました`, "見る", () => goToDay(entry.date));
    });
    b.textContent = "戻す";
    row.append(...(entry.photos.length ? [thumbImage(entry.photos[0])] : []), box, b);
    return row;
  }) : [el("p", "none", "最近消した日記はありません。")]));
  $("gone-clear").hidden = !list.length;
}
$("gone-clear").addEventListener("click", async () => {
  if (!confirm("最近消した日記を、この端末から完全に消します。元に戻せません。")) return;
  const list = await db.getAll("gone");
  if (await attempt(() => db.dropGone(list.map((x) => x.id)))) await renderGone();
});
$("open-gone").addEventListener("click", async () => { await renderGone(); $("gone-page").showModal(); });
$("open-settings").addEventListener("click", () => renderGone().catch(console.error));

/** 名前や期間を直している途中で閉じたら（下へ払う・Android の「戻る」）、続きに戻れるようにする */
for (const [id, form] of [["trip-editor", "trip-form"], ["spot-editor", "spot-form"]]) {
  const now = () => [...$(form).querySelectorAll("input")].map((x) => x.value).join("\n");
  let before = "", done = false;
  new MutationObserver(() => { if ($(id).open) { if (!done) before = now(); done = false; } }).observe($(id), { attributeFilter: ["open"] });
  $(form).addEventListener("submit", () => { done = "saved"; });
  $(form).querySelector(".danger").addEventListener("click", () => { done = "saved"; });
  $(id).addEventListener("close", () => {
    if (done === "saved" || now() === before) { done = false; return; }
    toast("保存せずに閉じました", "編集に戻る", () => { done = "back"; $(id).showModal(); });
  });
}

let quitting = false; // 「やめる」を押して閉じたか。払って閉じたときと違い、直しかけは取っておかない
$("edit-cancel").addEventListener("click", () => { quitting = true; $("editor").close(); });

// Android の「戻る」でうっかり閉じても、直しかけの内容に戻れるようにする
$("editor").addEventListener("close", () => {
  const quit = quitting;
  quitting = false;
  if (editFinished || editState() === editBefore) { if (keptEdit()?.id === editingId) dropEdit(); return; }
  if (quit) dropEdit();
  toast("保存せずに閉じました", "編集に戻る", () => { $("editor").showModal(); keepEdit(); });
});

/* ---------- 離れた月へ飛ぶ（カレンダーの「〇年〇月」を押したとき） ---------- */

/** 1年分の月を、日記の件数つきで出す。選ぶと、その月でいちばん新しい日記の日へ */
function renderYear() {
  const y = yearShown;
  $("month-title").textContent = `${y}年`;
  const now = fromKey(todayKey()).getFullYear(), first = Math.min(y, now, ...entries.map((e) => Number(e.date.slice(0, 4))));
  $("month-years").replaceChildren(...Array.from({ length: Math.max(y, now) - first + 1 }, (_, i) => {
    const b = button("", `${first + i}年`, () => { yearShown = first + i; renderYear(); });
    b.textContent = first + i;
    b.setAttribute("aria-pressed", first + i === y);
    return b;
  }));
  $("month-grid").replaceChildren(...Array.from({ length: 12 }, (_, m) => {
    const first = toKey(new Date(y, m, 1));
    const inside = entries.filter((e) => e.date.startsWith(first.slice(0, 7))).map((e) => e.date);
    const b = button(inside.length ? "" : "none", "", () => { $("month").close(); select(inside.sort().at(-1) ?? first); });
    b.append(`${m + 1}月`, el("small", "", inside.length ? `${inside.length}件` : "—"));
    if (selected.startsWith(first.slice(0, 7))) b.setAttribute("aria-current", "date");
    return b;
  }));
}

$("open-month").addEventListener("click", () => {
  if (!monthView) return setMonthView(true);
  yearShown = fromKey(selected).getFullYear();
  renderYear();
  $("month").showModal();
});
$("month-today").addEventListener("click", () => { $("month").close(); dropWay(); select(todayKey()); });
$("prev-year").addEventListener("click", () => { yearShown--; renderYear(); });
$("next-year").addEventListener("click", () => { yearShown++; renderYear(); });
$("go-today").addEventListener("click", () => { dropWay(); select(todayKey()); });

// 外側を押したら閉じる。直している途中の画面は、書いたものが消えないよう閉じない
$("month").addEventListener("click", (e) => { if (e.target === $("month") && e.clientY < $("month").getBoundingClientRect().top) $("month").close(); });

/* ---------- まとめ（旅など、名前を付けた期間） ---------- */

/** 何日間か。夜中（朝4時まで）に帰ったら、その日は前の日の続き */
const tripLength = (t) => dayNumber(t.start, t.end) - (t.endTime && t.endTime < "04:00" && t.end > t.start ? 1 : 0);
const rangeText = (t) => {
  const days = tripLength(t);
  const year = (key) => `${key.slice(0, 4)}年`;
  const from = [year(t.start) + dayText(t.start), t.startTime].filter(Boolean).join(" ");
  if (t.start === t.end) return from + (t.endTime ? `〜${t.endTime}` : "");
  const to = (year(t.end) === year(t.start) ? "" : year(t.end)) + dayText(t.end); // 年をまたぐ旅だけ、終わりにも年を付ける
  return `${from}〜${[to, t.endTime].filter(Boolean).join(" ")}・${days}日間`;
};
/** 出発・帰宅の時刻が決めてあれば、その前後の日記は含めない */
const inTrip = (t, e) => t.start <= e.date && e.date <= t.end &&
  !(t.startTime && e.date === t.start && timeOf(e) < t.startTime) && !(t.endTime && e.date === t.end && timeOf(e) > t.endTime);
/** 日記の入っているまとめ。期間が重なっていれば、先に始まったほう（同じ日に始まったら、長いほう） */
let tripsBy = {};
function tripOf(e) {
  if (tripsBy.trips !== trips) tripsBy = { trips, list: trips.toSorted((a, b) => a.start.localeCompare(b.start) || b.end.localeCompare(a.end)), found: new WeakMap() };
  if (!tripsBy.found.has(e)) tripsBy.found.set(e, tripsBy.list.find((t) => inTrip(t, e)));
  return tripsBy.found.get(e);
}
/** スポットへの訪問（新しい順） [{ days: 行った日（新しい順）, list: 数えた日記 }] */
const visitsOf = (spot) => visitsTo(spot, entries, todayKey(), tripOf, inOrder);
/** その訪問の、はじめの日記 */
const firstOf = (visit) => visit.list.reduce((a, b) => (inOrder(b, a) < 0 ? b : a));
/** 一覧に付けるラベル。まとめに入っている日記はまとめの名前、ふだんの日記は「日記」 */
const whereTags = (e) => {
  const inTrips = trips.filter((t) => inTrip(t, e)).map((t) => ["in-trip", t.title]);
  return inTrips.length ? inTrips : [["diary", "日記"]];
};
/** 旅の中では、寝る前に書いた夜中の分（朝4時まで）を前の日の続きとして読む。日記の日付は変えない */
const tripDayOf = (t, e) => timeOf(e) < "04:00" && e.date > t.start ? addDays(e.date, -1) : e.date;
const entriesIn = (t) => entries.filter((e) => inTrip(t, e)).sort(inOrder);
/** まとめの表紙。日記から選んだ写真がまとめから無くなっていたら（消した・期間を変えた）、いちばん早い写真にする */
function coverOf(trip, inside) {
  const photos = inside.flatMap((e) => e.photos);
  return ownCover(trip) ?? photos.find((p) => p.id === trip.cover) ?? photos[0];
}
const photoCount = (list) => list.reduce((n, e) => n + e.photos.length, 0);
const amount = (list) => `日記${list.length}件` + (photoCount(list) ? `・写真${photoCount(list)}枚` : "");

/* ふりかえりの検索。まとめ・スポットを1つの単位として、名前と中の日記を合わせて全部のことばが出てくるものを探す */
const unitWords = () => toWords($("unit-query").value);
const hasAny = (text, words) => words.some((w) => matches(text, [w]));

/** 当たれば { named: 名前だけで当たったか, hits: 当たった日記 }、外れれば null */
function searchUnit(names, list, words) {
  const inName = (w) => names.some((n) => matches(n, [w]));
  const hits = list.filter((e) => hasAny(e.text, words));
  if (!words.every((w) => inName(w) || hits.some((e) => matches(e.text, [w])))) return null;
  return { named: words.every(inName), hits };
}

function hitNote({ hits }) {
  const text = hits[0]?.text ?? "";
  const words = unitWords();
  const note = el("small", "hits", `日記${hits.length}件に一致：`);
  note.append(...marked(text, words).childNodes);
  return note;
}

const namedFirst = (a, b) => (b.found?.named ?? 0) - (a.found?.named ?? 0);

/** 探しているときは、開いた先でも当たった日記を示す */
function showHits(box, words) {
  if (!words.length) return;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const rows = [...box.querySelectorAll(".entry")].filter((r) => hasAny(byId.get(r.dataset.id)?.text ?? "", words));
  rows.forEach((r) => r.classList.add("found"));
  rows[0]?.scrollIntoView({ block: "center" });
}

function renderUnits() {
  updateSpots();
  const words = unitWords();
  const nTrips = renderTrips();
  const nSpots = renderSpots();
  // もう片方にだけ当たったときも気づけるように、件数を出す
  $("tab-trips").parentElement.classList.toggle("counted", words.length > 0);
  $("tab-trips").textContent = words.length ? `まとめ ${nTrips}件` : "まとめ";
  $("tab-spots").textContent = words.length ? `スポット ${nSpots}件` : "スポット";
  if (words.length || !$("photos-panel").hidden) renderPhotos(); // 枚数が多いので、見えないときは並べない
  else $("tab-photos").textContent = "写真";
  renderLinks();
  renderStars();
  renderFixes();
}

function renderTrips() {
  const words = unitWords();
  renderTours(words.length > 0);
  const list = trips
    .map((t) => ({ t, found: words.length ? searchUnit([t.title], entriesIn(t), words) : undefined }))
    .filter((x) => x.found !== null)
    .sort((a, b) => namedFirst(a, b) || b.t.start.localeCompare(a.t.start));
  const card = ({ t, found }, shape) => {
    const inside = entriesIn(t);
    const now = t.start <= todayKey() && todayKey() <= t.end;
    const cover = coverOf(t, inside);
    const row = button(["album", shape, !cover && "plain-cover", now && "going"].filter(Boolean).join(" "), "", () => { openTrip(t.id); showHits($("trip-days"), words); });
    if (cover) row.append(thumbImage(cover)); else row.dataset.initial = [...t.title].slice(0, 2).join("");
    const about = el("div");
    if (now) about.append(el("small", "now", `いま${dayNumber(t.start, todayKey())}日目`));
    const short = (k) => `${fromKey(k).getMonth() + 1}/${fromKey(k).getDate()}`;
    const when = el("small", "when", [...new Set([t.start, t.end])].map(short).join("〜"));
    when.append(el("span", "length", `・${tripLength(t)}日間`));
    about.append(el("strong", "", t.title), when, el("small", "amount", amount(inside)));
    if (found?.hits.length) about.append(hitNote(found));
    row.append(about);
    row.title = t.title;
    row.setAttribute("aria-label", `${t.title} ${rangeText(t)} ${amount(inside)}`);
    return row;
  };
  // 探しているときは、年で分けずに当たった順で1列に並べる
  const groups = words.length ? [["", list]] : [...Map.groupBy(list, ({ t }) => t.start.slice(0, 4))];
  $("trip-list").replaceChildren(...(list.length ? groups.map(([year, items], g) => {
    const group = el("section", "trip-year");
    if (year) {
      const head = el("h3", "year");
      const b = button("", "", () => tripSize === "years" ? sizeTrips(tripNear, head) : sizeTrips("years", head));
      b.append(`${year}年`, el("small", "", `${items.length}件`));
      head.append(b, ...(year <= todayKey().slice(0, 4) ? [yearLink(year)] : []));
      group.append(head);
    }
    const albums = el("div", "albums");
    // いちばん新しいものは大きく。残りは2つずつ並べ、1つ余ったら横長にする
    const lead = g === 0 ? 1 : 0, odd = (items.length - lead) % 2;
    albums.append(...items.map((x, i) => card(x, x.found || i < lead ? "first" : odd && i === items.length - 1 ? "across" : "")));
    group.append(albums);
    return group;
  }) : [el("p", "", words.length ? "当てはまるまとめはありません。" : "旅行や行事に名前を付けて、その間の日記をまとめて読めます。左上の「＋ まとめ」から作れます。")]));
  wearTripSize();
  return list.length;
}

/* まとめの並べ方。2本指でつまむと小さくなり、何年分も見渡せる。広げると元に戻る */
const TRIP_SIZES = { years: "年ごと", small: "小さく", large: "大きく" }; // 小さい順
const SIZE_KEY = "nikki-trip-size";
let tripSize = setting(SIZE_KEY, "large");
if (!Object.hasOwn(TRIP_SIZES, tripSize)) tripSize = "large";
let tripNear = tripSize === "years" ? "large" : tripSize; // 「年ごと」から戻るときの大きさ

function wearTripSize() {
  const searching = unitWords().length > 0;
  $("trip-list").className = searching ? "large" : tripSize;
  $("trip-sizes").hidden = searching || trips.length < 4; // 少ないうちは、切り替えるほどではない
  for (const b of $("trip-sizes").children) b.setAttribute("aria-pressed", b.dataset.is === tripSize);
}

/** 並べ方を変える。at が見出しならその年を上へ、{ x, y } ならその下にあるまとめを同じ高さに保つ */
function sizeTrips(size, at) {
  if (size === tripSize) return;
  const box = $("trips"), list = $("trip-list");
  const tiles = [...list.querySelectorAll(".album")], heads = [...list.querySelectorAll(".year")];
  const before = new Map([...tiles, ...heads].map((n) => [n, n.getBoundingClientRect()])); // 動いている途中なら、いま見えている所から
  const far = (r) => Math.hypot(Math.max(r.left - at.x, 0, at.x - r.right), Math.max(r.top - at.y, 0, at.y - r.bottom));
  const isHead = at instanceof Element;
  const anchor = isHead ? at : tiles.reduce((a, b) => (far(before.get(b)) < far(before.get(a)) ? b : a));
  const middle = (r) => r.top + r.height / 2;

  tripSize = size;
  if (size !== "years") tripNear = size;
  keepSetting(SIZE_KEY, size);
  list.style.transform = "";
  for (const n of before.keys()) n.getAnimations().forEach((a) => a.cancel());
  wearTripSize();
  const now = anchor.getBoundingClientRect();
  box.scrollTop += isHead ? now.top - box.querySelector(".tabs-bar").getBoundingClientRect().bottom - 4 : middle(now) - middle(before.get(anchor));

  // 1つずつ、前の場所から新しい場所へ動かす。どれがどこへ行ったか、目で追えるように
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const seen = (r) => r.bottom > 0 && r.top < innerHeight;
  const moves = [...before].map(([n, from]) => [n, from, n.getBoundingClientRect()]).filter(([, from, to]) => seen(from) || seen(to));
  const timing = { duration: 280, easing: "cubic-bezier(.2, .8, .2, 1)" };
  for (const [n, from, to] of moves) {
    const scale = n.matches(".album") ? ` scale(${from.width / to.width}, ${from.height / to.height})` : "";
    n.animate([{ transformOrigin: "0 0", transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)${scale}` }, { transformOrigin: "0 0", transform: "none" }], timing);
    n.querySelector("div")?.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], timing);
  }
}

$("trip-sizes").append(...Object.entries(TRIP_SIZES).map(([is, label]) => {
  const b = button("", "", () => sizeTrips(is, { x: innerWidth / 2, y: innerHeight / 2 }));
  b.dataset.is = is;
  b.textContent = label;
  return b;
}));
pinchSteps($("trips"), $("trip-list"), {
  usable: () => !$("trips-panel").hidden && !unitWords().length && trips.length > 1,
  next(way, at) {
    const size = Object.keys(TRIP_SIZES)[Object.keys(TRIP_SIZES).indexOf(tripSize) + way];
    if (at && size) sizeTrips(size, at);
    return !!size;
  },
});

/* すべての写真。月ごとに並べ、押すとその日記といっしょに見られる */
const PHOTO_STEP = 150; // 一度に並べる枚数の目安（月の途中では切らない）。続きは「もっと前の写真」で足す
let photoLimit = PHOTO_STEP;
let photoYear = ""; // 選んでいる年。"" ならすべて
function renderPhotos() {
  const words = unitWords();
  const every = entries.filter((e) => e.photos.length && (!words.length || matches(e.text, words) || tripsOn(e.date).some((t) => matches(t.title, words)))).sort((a, b) => inOrder(b, a));
  $("tab-photos").textContent = words.length ? `写真 ${photoCount(every)}枚` : "写真";
  if ($("photos-panel").hidden) return; // 探しているときの枚数だけ出す
  const years = [...Map.groupBy(every, (e) => e.date.slice(0, 4))];
  if (!years.some(([y]) => y === photoYear)) photoYear = "";
  const list = photoYear ? every.filter((e) => e.date.startsWith(photoYear)) : every;
  const months = [...Map.groupBy(list, (e) => e.date.slice(0, 7))];
  const run = list.flatMap((e) => e.photos.map((_, i) => [e, i]));
  let shown = 0, count = 0;
  while (shown < months.length && count < photoLimit) count += photoCount(months[shown++][1]);
  const nodes = months.slice(0, shown).flatMap(([month, inside]) => {
    const head = el("h3", "year", `${month.slice(0, 4)}年${Number(month.slice(5))}月`);
    head.append(el("small", "", `${photoCount(inside)}枚`));
    const grid = el("div", "wall");
    grid.append(...inside.flatMap((e) => e.photos.map((p, i) => {
      const b = button("", `${formatDate(e.date)}の写真`, () => openViewer(e, i, run, true));
      b.append(thumbImage(p));
      return b;
    })));
    return [head, grid];
  });
  if (shown < months.length) {
    const more = button("text wide", "", () => { photoLimit = count + PHOTO_STEP; renderPhotos(); });
    more.textContent = "もっと前の写真";
    nodes.push(more);
  }
  if (nodes.length && !words.length && !photoYear) nodes.unshift(...memoryCard());
  if (years.length > 1) {
    const chips = el("div", "chips photo-years");
    chips.append(...[["", every], ...years].map(([y, of]) => {
      const b = button("", "", () => { photoYear = y; photoLimit = PHOTO_STEP; const x = chips.scrollLeft; renderPhotos(); $("photos-panel").querySelector(".photo-years").scrollLeft = x; $("trips").scrollTop = Math.min($("trips").scrollTop, $("photos-panel").offsetTop - $("trips").querySelector(".tabs-bar").offsetHeight); });
      b.append(y ? `${y}年` : "すべて", el("small", "", photoCount(of).toLocaleString()));
      b.setAttribute("aria-pressed", String(y === photoYear));
      return b;
    }));
    nodes.unshift(chips);
  }
  $("photos-panel").replaceChildren(...(nodes.length ? nodes : [el("p", "none", "写真はまだありません。")]));
}

/* 検索やまとめから日記へ移ると、開いていた画面は閉じる。押した所まで戻れるように、開いていた順と、動かしてあった位置を覚えておく */
const WAYS = {
  search: () => [`「${$("query").value.trim()}」`, "の検索結果に戻る"],
  trips: () => ["ふりかえり", "に戻る"],
  trip: () => [`「${$("trip-title").textContent}」`, "に戻る"],
  spot: () => [`「${$("spot-title").textContent}」`, "に戻る"],
  sameday: () => ["同じ日の日記", "に戻る"],
  year: () => [`${yearOpen}年のふりかえり`, "に戻る"],
};
let wayBack = null;
let backKey = null;

/** entryId は、検索結果で押した日記 */
function keepWay(entryId) {
  frontPage();
  const open = [...opened].filter((d) => d.id in WAYS);
  if (!open.length && monthView && monthList && !document.querySelector("dialog[open]")) { // 1か月の一覧から、日を開いた
    wayBack = { month: selected, top: $("timeline").scrollTop };
    $("way-back").querySelector("b").textContent = `${fromKey(selected).getMonth() + 1}月の一覧`;
    $("way-back").querySelector("span").textContent = "に戻る";
    return;
  }
  if (!open.length) return; // 日記から日記へ移っただけなら、前の戻り先のまま
  wayBack = {
    entryId, tripId, spotId, yearOpen, sameDay,
    words: ["unit-query", "trip-query"].map((id) => [$(id), $(id).value]),
    finding: $("trip").classList.contains("finding"),
    open: open.map((d) => [d, [d, ...d.querySelectorAll("[id]")].filter((x) => x.scrollTop || x.scrollLeft).map((x) => [x, x.scrollLeft, x.scrollTop])]),
  };
  const [name, rest] = WAYS[open.at(-1).id]();
  $("way-back").querySelector("b").textContent = name;
  $("way-back").querySelector("span").textContent = rest;
}
function dropWay() { wayBack = null; showWay(); }

/** 戻る案内と、Android の「戻る」・パソコンの Esc。書いている間は、どちらも出さない・効かせない */
function showWay() {
  const on = !!wayBack && (!when || folded);
  $("way-back").hidden = !on;
  if (!("CloseWatcher" in self) || on === !!backKey) return;
  if (!on) { backKey.destroy(); backKey = null; return; }
  backKey = new CloseWatcher();
  backKey.onclose = () => { backKey = null; goBack(); };
}

function goBack() {
  const way = wayBack;
  dropWay();
  if (!way) return;
  if (way.month) {
    selected = way.month;
    setMonthView(true);
    $("timeline").scrollTop = way.top;
    return;
  }
  ({ tripId, spotId, yearOpen, sameDay } = way);
  for (const [box, words] of way.words) box.value = words;
  $("trip").classList.toggle("finding", way.finding);
  $("query").disabled = true; // 開いたときにことばの欄へ入ると、キーボードが出て一覧が隠れる
  for (const [d] of way.open) if (!d.open) d.showModal();
  $("query").disabled = false;
  refresh();
  for (const [, places] of way.open) for (const [box, left, top] of places) box.scrollTo(left, top);
  const row = way.entryId && $("results").querySelector(`[data-id="${CSS.escape(way.entryId)}"]`);
  if (!row) return;
  row.classList.add("been");
  row.focus({ preventScroll: true });
}
$("way-back").firstElementChild.addEventListener("click", goBack);
$("way-back").lastElementChild.addEventListener("click", dropWay);

function goToDay(key, entryId) {
  keepWay(entryId);
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  showWay();
  if (monthView && monthList) setMonthView(false); // 一覧のままでは、その日の日記が読めない
  select(key);
}

function renderTrip() {
  updateSpots();
  const trip = trips.find((t) => t.id === tripId);
  if (!trip) return $("trip").close();
  $("trip-title").textContent = trip.title;
  $("trip-cover").querySelector("strong").textContent = trip.title;
  const inside = entriesIn(trip);
  const [, range, length] = rangeText(trip).match(/^(.*?)(?:・(\d+日間))?$/s);
  $("trip-range").textContent = `${range}\n${[length, amount(inside)].filter(Boolean).join("・")}`; // 長さは下の行へ（1行目が長いと、途中で割れるため）
  const cover = coverOf(trip, inside);
  if ($("trip-cover-photo").dataset.of !== (cover?.id ?? "")) {
    $("trip-cover-photo").dataset.of = cover?.id ?? "";
    $("trip-cover-photo").replaceChildren(...(cover ? [thumbImage(cover)] : []));
  }
  $("trip").classList.toggle("has-cover", !!cover);
  const words = toWords($("trip-query").value);
  const total = tripLength(trip);
  const span = total > 1 ? `${total}日間すべて` : "この日";
  const shown = words.length ? inside.filter((e) => matches(e.text, words)) : inside;
  $("trip-found").textContent = !words.length ? "" : shown.length ? `${span}から${shown.length}件見つかりました。\n文章を押すと、前後の日記も見られます。` : `${span}に、当てはまる日記はありません。`;
  const byDay = Map.groupBy(shown, (e) => tripDayOf(trip, e));
  // 2週間までなら、まだ書いていない日も出す（抜けている日に気づけるように）
  const days = total > 14 ? [...byDay.keys()] : Array.from({ length: total }, (_, i) => addDays(trip.start, i)).filter((d) => byDay.has(d) || d <= todayKey());
  const nodes = days.filter((day) => !words.length || byDay.has(day)).flatMap((day) => {
    const list = byDay.get(day) ?? [];
    const heading = button("trip-day", "", () => goToDay(day));
    heading.dataset.day = day;
    heading.append(el("b", "", `${dayNumber(trip.start, day)}日目`), el("small", "", [dayText(day), list.length && amount(list)].filter(Boolean).join("・")));
    return [heading, ...(words.length ? [] : weatherFor(day, trip)), ...(list.length ? list.flatMap((e, i) => e.date !== day && (i === 0 || list[i - 1].date === day) ? [el("p", "midnight", `ここから ${formatDate(e.date)}`), entryRow(e)] : [entryRow(e)]) : [el("p", "no-entry", "この日の記録はまだありません。")])];
  });
  $("trip-days").replaceChildren(...(words.length ? [] : tripSpent(trip, inside)), ...(inside.length ? nodes : [el("p", "", "この期間の日記はまだありません。")]), ...(words.length || !inside.length ? [] : weatherCredit()));
  markWords($("trip-days"), words);
  $("trip-nav").replaceChildren(...(inside.length && days.length > 1 ? days.map((day) => {
    const b = button(byDay.has(day) ? "" : "none", "", () => showTripDay(day));
    b.dataset.day = day;
    b.append(`${dayNumber(trip.start, day)}日目`, el("small", "", `${fromKey(day).getMonth() + 1}/${fromKey(day).getDate()}(${WEEKDAYS[fromKey(day).getDay()]})`));
    // 探すのはまとめ全体から。見つかった日に、件数の印を付ける
    if (words.length) {
      const n = byDay.get(day)?.length ?? 0;
      b.disabled = !n;
      if (n) b.append(el("i", "hits", n));
      b.setAttribute("aria-label", `${dayNumber(trip.start, day)}日目 ${formatDate(day)} ${n ? `${n}件見つかりました` : "当てはまる日記なし"}`);
    }
    return b;
  }) : []));
  markTripDay();
}

/* ---------- その日の天気 ---------- */

const WEATHER_KEY = "nikki-weather-home"; // ふだんの場所（市区町村の番号）。"off" なら出さない。空なら、まだ選んでいない
const weatherHome = () => townOf(setting(WEATHER_KEY, ""));
const weatherOnUse = () => /^\d/.test(setting(WEATHER_KEY, ""));
/** まとめの1日ごとの行き先。日記の地名から見当をつける。自分で選んだ日（trip.towns）は、それを使う */
let townMemo = {};
function tripTown(trip, day, home) {
  if (townMemo.entries !== entries || townMemo.trips !== trips || townMemo.home !== home) townMemo = { entries, trips, home, found: new Map() };
  if (!townMemo.found.has(trip.id)) {
    const texts = Map.groupBy(entriesIn(trip), (e) => tripDayOf(trip, e));
    const days = Array.from({ length: Math.min(60, tripLength(trip)) }, (_, i) => addDays(trip.start, i));
    const list = guessTowns(trip.title, days.map((d) => (texts.get(d) ?? []).map((e) => ownWords(e.text)).join("\n")), home);
    townMemo.found.set(trip.id, new Map(days.map((d, i) => [d, list[i]])));
  }
  const own = trip.towns?.[day];
  return own === "" ? null : townOf(own) ?? townMemo.found.get(trip.id).get(day) ?? null;
}
/** 旅の日は旅先とふだんの場所、そのほかの日はふだんの場所だけ */
function weatherFor(day, trip) {
  const chosen = setting(WEATHER_KEY, "");
  if (chosen === "off" || day > todayKey()) return [];
  if (!chosen) {
    if (trip && day !== trip.start) return []; // まとめでは、1日目にだけ出す
    return [button("weather-ask", "", () => openTownPicker())].map((b) => { b.append("この日の天気を出す", el("small", "", "場所を選ぶ ›")); return b; });
  }
  const home = weatherHome();
  if (!home) { openTowns().then(redrawWeather, console.error); return []; }
  const away = trip && tripTown(trip, day, home);
  return [weatherBox(day, [
    ...(away && away !== home ? [{ town: away, pick: () => openTownPicker({ trip, day }) }] : []),
    { town: home, pick: () => openTownPicker(trip && (!away || away === home) ? { trip, day } : undefined) },
  ])];
}
/** 天気のデータの出どころ（使う条件なので、出している画面には必ず置く） */
function weatherCredit() {
  if (!weatherHome()) return [];
  const a = el("a", "", "Open-Meteo.com");
  Object.assign(a, { href: WEATHER_SOURCE, target: "_blank", rel: "noopener noreferrer" });
  const p = el("p", "credit", "天気のデータ：");
  p.append(a);
  return [p];
}
function redrawWeather() {
  if ($("copying").open) renderCopying();
  if ($("trip").open) renderTrip();
  renderWeatherBrief();
}
function renderWeatherBrief() {
  const chosen = setting(WEATHER_KEY, "");
  $("weather-brief").textContent = !chosen ? "その日の天気を、日記と一緒に出せます" : chosen === "off" ? "出していません" : `${weatherHome()?.name ?? ""}と、旅先の天気を出しています`;
}

let townFor = null; // 選んでいるのが旅先なら { trip, day }、ふだんの場所なら null
async function openTownPicker(place = null) {
  townFor = place;
  try { await openTowns(); } catch (err) { console.error(err); return toast("市区町村の表を読めませんでした。もう一度お試しください。"); }
  $("town-query").value = "";
  $("town-title").textContent = townFor ? "この日の旅先" : "ふだんの場所";
  $("town-note").textContent = townFor ? `${dayText(townFor.day)}に、どこの天気を出すかを選びます。` : "日記を書いた日の天気を、ここの分で出します。まとめの日には、旅先の天気も並べます。";
  renderTowns();
  if (!$("town-page").open) $("town-page").showModal();
}
function renderTowns() {
  const word = $("town-query").value.trim();
  const now = townFor ? tripTown(townFor.trip, townFor.day, weatherHome()) : weatherHome();
  const inside = townFor ? entriesIn(townFor.trip) : [];
  const texts = townFor ? [townFor.trip.title, ...inside.filter((e) => tripDayOf(townFor.trip, e) === townFor.day), ...inside].map((x) => (typeof x === "string" ? x : ownWords(x.text))) : [];
  const list = word ? findTowns(word) : [...new Set([now, ...townsNamed(texts, now && townFor ? [now.pref] : [])].filter(Boolean))].slice(0, 12);
  $("town-list").replaceChildren(...list.map((t) => {
    const b = button("menu-row", "", () => pickTown(t.code)), box = el("span", "", t.name);
    box.append(el("small", "", t.pref + t.city));
    b.append(box, ...(t === now ? [el("b", "now", "いま")] : []));
    return b;
  }), ...(word && !list.length ? [el("p", "none", "見つかりませんでした。市区町村の名前だけを入れてみてください。")] : []),
  ...(word ? [] : [townFor ? button("menu-row off", "", () => pickTown("")) : button("menu-row off", "", () => pickTown("off"))].map((b) => { b.append(el("span", "", townFor ? "旅先の天気を出さない" : "天気を出さない")); return b; })));
}
async function pickTown(code) {
  const place = townFor;
  if (!place) {
    keepSetting(WEATHER_KEY, code);
    $("town-page").close();
    redrawWeather();
    return toast(code === "off" ? "天気を出さないようにしました" : `${townOf(code).name}の天気を出します`);
  }
  const put = async (days) => {
    const before = trips.find((t) => t.id === place.trip.id);
    if (!before) return;
    const next = { ...before, towns: { ...before.towns, ...Object.fromEntries(days.map((d) => [d, code])) }, updatedAt: stamp(before) };
    if (!(await attempt(() => db.put("trips", next)))) return;
    trips = trips.map((t) => (t.id === next.id ? next : t));
    redrawWeather();
  };
  $("town-page").close();
  await put([place.day]);
  const length = tripLength(place.trip);
  const on = `${fromKey(place.day).getMonth() + 1}/${fromKey(place.day).getDate()}`;
  const said = code ? `${on}を${townOf(code).name}にしました` : `${on}は、旅先の天気を出しません`;
  if (length > 1) toast(said, "ほかの日も", async () => { await put(Array.from({ length }, (_, i) => addDays(place.trip.start, i))); toast("このまとめのすべての日を、同じにしました"); });
  else toast(said);
}
$("town-query").addEventListener("input", renderTowns);
$("town-query").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) $("town-query").blur(); });
$("open-weather").addEventListener("click", () => openTownPicker());
$("open-settings").addEventListener("click", () => { renderWeatherBrief(); if (setting(WEATHER_KEY, "")) openTowns().then(renderWeatherBrief, console.error); });

/** まとめの間に使ったお金。1行で合計を出し、押すとジャンルと日ごとを開く */
let tripSpentOpen = false;
function tripSpent(trip, inside) {
  const ids = new Set(inside.map((e) => e.id)), day = new Map(inside.map((e) => [e.id, tripDayOf(trip, e)]));
  const rows = [...new Set(inside.map((e) => e.date))].flatMap((d) => spentOn(d)).filter((r) => ids.has(r.id) && !r.out);
  if (!rows.length) return [];
  const box = el("details", "trip-spent"), head = el("summary");
  head.append(el("span", "", "このまとめの出費"), el("b", "", yenText(yenSum(rows))));
  box.open = tripSpentOpen;
  box.addEventListener("toggle", () => { tripSpentOpen = box.open; });
  const days = [...Map.groupBy(rows, (r) => day.get(r.id))].sort(([a], [b]) => a.localeCompare(b));
  box.append(head, yenRows(byGenre(rows)), ...(days.length > 1 ? [el("h4", "part", "日ごと"), yenRows(days.map(([d, of]) => [`${dayNumber(trip.start, d)}日目 ${fromKey(d).getMonth() + 1}/${fromKey(d).getDate()}`, yenSum(of), () => showTripDay(d)]))] : []));
  return [box];
}

/** 当たったことばに色を付ける。スポットのリンクをまたいでも、文章の作りは変えない */
function markWords(box, words) {
  if (!globalThis.CSS?.highlights) return;
  const ranges = !words.length ? [] : [...box.querySelectorAll(".words")].flatMap((node) => {
    const texts = [];
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let at = 0; walk.nextNode(); at += walk.currentNode.length) texts.push([walk.currentNode, at]);
    const place = (i, isEnd) => { const [t, at] = texts.findLast(([, a]) => isEnd ? a < i : a <= i); return [t, i - at]; };
    return hitRanges(node.textContent, words).map(([from, to]) => {
      const r = new Range();
      r.setStart(...place(from, false));
      r.setEnd(...place(to, true));
      return r;
    });
  });
  CSS.highlights.set("trip-hit", new Highlight(...ranges));
}

$("trip-query").addEventListener("input", () => { renderTrip(); $("trip").scrollTop = 0; });
$("trip-query").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) $("trip-query").blur(); });
$("trip-find").addEventListener("click", () => { $("trip").classList.add("finding"); $("trip").scrollTop = 0; $("trip-query").focus(); });
$("trip-query").addEventListener("blur", () => { if (!$("trip-query").value) $("trip").classList.remove("finding"); });
const markCover = () => $("trip").classList.toggle("on-cover", $("trip").classList.contains("has-cover") && $("trip").scrollTop < 150 && !$("trip").classList.contains("finding"));
$("trip").addEventListener("scroll", markCover, { passive: true });
new MutationObserver(markCover).observe($("trip"), { attributes: true, attributeFilter: ["class", "open"] });
// 探しているときに文章を押したら、直す画面ではなく、前後の日記といっしょに見せる
$("trip-days").addEventListener("click", (e) => {
  const id = e.target.closest(".entry")?.dataset.id;
  if (!id || !toWords($("trip-query").value).length || !e.target.closest(".words") || e.target.closest(".link, .photos")) return;
  e.stopPropagation();
  $("trip-query").value = "";
  renderTrip();
  const row = $("trip-days").querySelector(`.entry[data-id="${CSS.escape(id)}"]`);
  row.classList.add("found");
  row.scrollIntoView({ block: "center" });
}, true);

const tripHeading = (day) => $("trip-days").querySelector(`[data-day="${day}"]`);
function showTripDay(day) {
  tripHeading(day)?.scrollIntoView();
  markTripDay(day);
}

/** いま見えている日を、上の「〇日目」に示す */
function markTripDay(chosen) {
  const headings = [...$("trip-days").querySelectorAll(".trip-day")];
  const top = $("trip-nav").getBoundingClientRect().bottom + 24;
  const day = chosen ?? (headings.findLast((h) => h.getBoundingClientRect().top <= top) ?? headings[0])?.dataset.day;
  for (const b of $("trip-nav").children) {
    if (b.dataset.day !== day) b.removeAttribute("aria-current");
    else if (!b.hasAttribute("aria-current")) {
      b.setAttribute("aria-current", "true");
      $("trip-nav").scrollLeft = b.offsetLeft - ($("trip-nav").clientWidth - b.offsetWidth) / 2;
    }
  }
}
let tripScroll = 0;
$("trip").addEventListener("scroll", () => {
  cancelAnimationFrame(tripScroll);
  tripScroll = requestAnimationFrame(() => {
    // いちばん下まで来たら、短くて上まで届かない最後の日を示す
    const box = $("trip");
    const end = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    markTripDay(end ? $("trip-nav").lastElementChild?.dataset.day : undefined);
  });
}, { passive: true });

function openTrip(id, day) {
  tripId = id;
  $("trip-query").value = "";
  $("trip").classList.remove("finding");
  renderTrip();
  $("trip").showModal();
  $("trip").scrollTop = 0;
  markTripDay();
  if (day && day !== trips.find((t) => t.id === id)?.start) showTripDay(day);
}

/* まとめの表紙を選ぶ。写真を押したら、そのまま決まる */
function renderCovers() {
  const trip = trips.find((t) => t.id === tripId);
  if (!trip) return $("covers").close();
  const inside = entriesIn(trip).filter((e) => e.photos.length);
  const now = coverOf(trip, inside);
  const auto = !now || now.id !== trip.cover;
  $("cover-auto").setAttribute("aria-pressed", auto);
  $("cover-auto").querySelector("small").textContent = inside.length ? "最初の写真" : "日記の写真はまだありません";
  const own = [];
  if (ownCover(trip)) {
    const b = button("", "カメラロールから選んだ写真（いまの表紙）", () => $("covers").close());
    b.setAttribute("aria-pressed", true);
    b.append(thumbImage(now));
    own.push(el("h3", "year", "カメラロールの写真"), el("div", "wall"));
    own[1].append(b);
  }
  $("cover-list").replaceChildren(...own, ...[...Map.groupBy(inside, (e) => tripDayOf(trip, e))].flatMap(([day, list]) => {
    const head = el("h3", "year", `${dayNumber(trip.start, day)}日目`);
    head.append(el("small", "", `${formatDate(day)}・${photoCount(list)}枚`));
    const grid = el("div", "wall");
    grid.append(...list.flatMap((e) => e.photos.map((p, i) => {
      const b = button("", `${formatDate(e.date)} ${timeOf(e)}の写真${e.photos.length > 1 ? i + 1 : ""}を表紙にする`, () => { $("covers").close(); setCover(trip.id, p.id); });
      b.setAttribute("aria-pressed", !auto && p.id === now?.id);
      b.append(thumbImage(p));
      return b;
    })));
    return [head, grid];
  }));
}
$("trip-cover-pick").addEventListener("click", () => {
  const trip = trips.find((t) => t.id === tripId);
  if (!trip) return;
  if (!ownCover(trip) && !photoCount(entriesIn(trip))) return pickFromRoll(); // 日記の写真がまだ無いので、並べるものがない
  renderCovers();
  $("covers").showModal();
  $("covers").scrollTop = 0;
  $("cover-list").querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "center" }); // 前に選んだ写真から探せるように
});
$("cover-auto").addEventListener("click", () => { $("covers").close(); setCover(tripId, null); });

/* カメラロールから選ぶ。日記には付けず、表紙だけに使う */
let coverFor = null; // 写真を選びに行っている間、表紙を変えるまとめの id
function pickFromRoll() {
  coverFor = tripId;
  $("cover-file").click();
}
$("cover-roll").addEventListener("click", pickFromRoll);
$("cover-file").addEventListener("change", async (e) => {
  const file = e.target.files[0], id = coverFor;
  e.target.value = "";
  if (!file || !id) return;
  const wait = (on) => {
    addingPhotos += on ? 1 : -1;
    fitDraft();
    for (const b of [$("cover-roll"), $("trip-cover-pick")]) b.disabled = on;
    $("cover-roll").querySelector("span").textContent = on ? "読み込んでいます…" : "カメラロールから選ぶ";
  };
  wait(true);
  try {
    const { id: photo, w, h } = await addPhoto(file);
    $("covers").close();
    await setCover(id, { id: photo, w, h });
  } catch (err) {
    if (err.name === "UnreadablePhoto") { console.warn(err); toast("この端末では読み込めない形式の写真でした。"); } else saveFailed(err);
  } finally {
    wait(false);
  }
});

/** 表紙を決める。photo は、日記の写真なら id、カメラロールから選んだ写真なら { id, w, h }。null なら、おまかせ（いちばん早い写真）に戻す */
async function setCover(id, photo, undoing) {
  const before = trips.find((t) => t.id === id);
  const to = photo?.id ?? photo;
  if (!before || (before.cover ?? null) === to) return;
  const { cover, coverPhoto, ...rest } = before;
  const next = { ...rest, ...(to && { cover: to }), ...(photo?.id && { coverPhoto: photo }), updatedAt: stamp(before) };
  if (!(await attempt(() => db.put("trips", next)))) return;
  trips = merge(trips, [next]);
  refresh();
  if (undoing) return;
  if ($("trip").open) $("trip").scrollTop = 0; // 変わった表紙を見せる
  toast(photo ? `「${next.title}」の表紙にしました` : "表紙をおまかせに戻しました", "元に戻す", () => setCover(id, ownCover(before) ?? cover ?? null, true));
}

/** trip は直すまとめ。新しく作るときは null。found に、はじめに入れておく期間と時刻を渡せる */
function openTripEditor(trip, found) {
  const from = found ?? trip;
  tripId = trip?.id ?? null;
  $("trip-name").value = trip?.title ?? "";
  $("trip-start").value = from?.start ?? selected;
  $("trip-end").value = from?.end ?? selected;
  $("trip-start-time").value = from?.startTime ?? "";
  $("trip-end-time").value = from?.endTime ?? "";
  $("trip-delete").hidden = !trip;
  const names = found && !trip ? tourNames(found.start, found.end) : [];
  $("trip-names").hidden = !names.length;
  $("trip-names").replaceChildren(...names.map((name) => {
    const b = button("", `名前を「${name}」にする`, () => { $("trip-name").value = name; });
    b.textContent = name;
    return b;
  }));
  openPick = null;
  middleOpen = false;
  $("trip-editor").showModal();
  if (from) $("trip-picks").focus({ preventScroll: true }); // 名前の欄に入るとキーボードが出て、日記が隠れるため
  renderPicks();
  showPick($("trip-end").value !== trip?.end && trip ? "to" : "from"); // 期間の直しは、変わったほうから見せる
}

/* 日記を見ながら、はじまりとおわりを決める。押した日記の下に「ここから」「ここまで」を出す */
const PICK_AROUND = 2; // 期間の前後に、何日分を並べておくか
const PICK_LONG = 8;   // これより長い期間は、あいだの日を畳んでおく
let openPick = null, middleOpen = false;
const pickedRange = () => ({ start: $("trip-start").value, end: $("trip-end").value, startTime: $("trip-start-time").value.slice(0, 5), endTime: $("trip-end-time").value.slice(0, 5) });
function renderPicks() {
  const t = pickedRange();
  if (!t.start || !t.end || t.end < t.start) return $("trip-picks").replaceChildren(el("p", "", "「はじまり」と「おわり」の日を入れると、日記が並びます。"));
  const from = addDays(t.start, -PICK_AROUND), to = addDays(t.end, PICK_AROUND), long = dayNumber(t.start, t.end) > PICK_LONG && !middleOpen;
  const hidden = (d) => long && d > addDays(t.start, 1) && d < addDays(t.end, -1);
  const all = entries.filter((e) => from <= e.date && e.date <= to).sort(inOrder);
  const inside = all.filter((e) => inTrip(t, e)), first = inside[0], last = inside.at(-1);
  const rows = [];
  for (const [day, list] of Map.groupBy(all.filter((e) => !hidden(e.date)), (e) => e.date)) {
    if (long && day >= addDays(t.end, -1) && !rows.some((r) => r.id === "pick-middle")) {
      const more = button("text", "", () => { middleOpen = true; renderPicks(); });
      more.id = "pick-middle";
      more.textContent = `あいだの${dayNumber(t.start, t.end) - 4}日も見る`;
      rows.push(more);
    }
    rows.push(el("h3", "", dayText(day)));
    for (const e of list) {
      const b = button("span-row", "", () => { openPick = openPick === e.id ? null : e.id; renderPicks(); $("trip-picks").querySelector(".span-row[aria-expanded=true]")?.focus({ preventScroll: true }); $("trip-picks").querySelector(".pick-set")?.scrollIntoView({ block: "nearest" }); });
      b.removeAttribute("aria-label");
      b.dataset.id = e.id;
      b.classList.toggle("in", inTrip(t, e));
      b.setAttribute("aria-expanded", openPick === e.id);
      const words = el("span", "", e.text ? brief(e.text).replace(/\s+/g, " ") : `写真${e.photos.length}枚`);
      b.append(el("b", "", timeOf(e)), words);
      if (e === first) words.prepend(el("i", "", "はじまり"));
      if (e === last) words.prepend(el("i", "", "おわり"));
      if (e.photos.length) b.append(thumbImage(e.photos[0]));
      rows.push(b);
      if (openPick !== e.id) continue;
      const set = el("div", "row pick-set");
      for (const [name, side] of [["ここから", "from"], ["ここまで", "to"]]) {
        const s = button("text primary", `${dayText(e.date)} ${timeOf(e)}を${side === "from" ? "はじまり" : "おわり"}にする`, () => setPick(e, side));
        s.textContent = name;
        set.append(s);
      }
      rows.push(set);
    }
  }
  $("trip-picks").replaceChildren(...(all.length ? rows : [el("p", "", "この期間の日記は、まだありません。")]));
}
/** 押した日記を、はじまりかおわりにする。前後が逆になるときは、もう片方も同じ日にそろえる */
function setPick(e, side) {
  const [mine, other] = side === "from" ? ["trip-start", "trip-end"] : ["trip-end", "trip-start"];
  $(mine).value = e.date;
  $(`${mine}-time`).value = timeOf(e);
  const t = pickedRange();
  if (t.end < t.start) { $(other).value = e.date; $(`${other}-time`).value = ""; }
  else if (t.start === t.end && t.startTime && t.endTime && t.endTime < t.startTime) $(`${other}-time`).value = "";
  openPick = null;
  renderPicks();
  showPick(side);
}
/** はじまり（おわり）の日記が見えるように、一覧だけを送る */
function showPick(side) {
  const box = $("trip-picks"), row = [...box.querySelectorAll(".span-row.in")].at(side === "from" ? 0 : -1);
  if (row) box.scrollTop = row.offsetTop - box.offsetTop - (side === "from" ? 64 : box.clientHeight - row.offsetHeight - 64);
}
for (const [id, side] of [["trip-start", "from"], ["trip-start-time", "from"], ["trip-end", "to"], ["trip-end-time", "to"]]) $(id).addEventListener("change", () => { openPick = null; renderPicks(); showPick(side); });

/* ---------- まだまとめていない旅 ---------- */

// 見つけ方は tours.js。返事は日記の tour に残すので、控えや同期でほかの端末にも伝わる
const TOUR_SPAN = 365; // さかのぼって探す日数
const TOUR_FRESH = 7;  // 終わったと分かってから、今日の日記の下に出しておく日数
let toursReady = false, toursFrom = [], tourList = [];
function toursNow() {
  if (!toursReady) return [];
  const today = todayKey(), from = [entries, entries.length, trips, today];
  if (from.some((x, i) => x !== toursFrom[i])) {
    toursFrom = from;
    tourList = findTours(entries, trips, { since: addDays(today, -TOUR_SPAN), today, timeOf, inOrder });
  }
  return tourList;
}
const tourDay = (key) => { const d = fromKey(key); return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS[d.getDay()]})`; };
const tourLength = (t) => t.start === t.end ? "日帰り" : `${dayNumber(t.start, t.end)}日間`;
const makeTour = (t) => openTripEditor(t.trip ? trips.find((x) => x.id === t.trip.id) : null, t);
const spanText = (t) => t.start === t.end ? tourDay(t.start) : `${tourDay(t.start)}〜${tourDay(t.end)}`;
/** まとめの期間と、日記から見た期間の違い */
function gapText(t) {
  const n = dayNumber(t.start, t.end) - dayNumber(t.trip.start, t.trip.end);
  return n > 0 ? `${n}日長い` : n < 0 ? `${-n}日短い` : "日にちがずれている";
}

/** 旅が終わった日と、終わったと分かってからしばらくの間の今日に出すカード */
function tourCard() {
  const today = todayKey(), fresh = (t) => addDays(t.at, TOUR_FRESH) >= today;
  const t = toursNow().findLast((x) => x.end === selected || (selected === today && fresh(x)));
  if (!t) return [];
  const card = el("section", "tour-card");
  card.setAttribute("aria-label", t.trip ? "まとめの期間を直す提案" : "まとめを作る提案");
  // 日付や語尾の途中で折り返さないように、まとまりごとに分ける
  const whole = (tag, ...parts) => { const line = el(tag); line.append(...parts.map((x) => el("span", "", x))); return line; };
  if (t.trip) card.append(whole("small", `「${t.trip.title}」のまとめが`, spanText(t.trip), "にあります"),
    whole("strong", spanText(t), "に直しますか？"),
    el("small", "", `日記では、${gapText(t)}ようです。`));
  else card.append(el("small", "", "旅の記録ができたようです"),
    el("strong", "", `${tourDay(t.start)} ${t.startTime}〜${t.start === t.end ? "" : `${tourDay(t.end)} `}${t.endTime}`),
    el("small", "", `${tourLength(t)}・${amount(t.list)}`));
  const add = (box, className, text, onClick) => { const b = button(className, "", onClick); b.textContent = text; b.removeAttribute("aria-label"); box.append(b); };
  add(card, "text primary", t.trip ? "期間を直す" : "まとめを作る", () => makeTour(t));
  const others = el("div", "row");
  if (fresh(t)) add(others, "text", "まだ旅の途中（あとで）", () => answerTour(t, t.from, "旅が終わったころに、また出します"));
  add(others, "text", t.trip ? "このままにする" : "作らない", () => dropTour(t));
  card.append(others);
  return [card];
}
const dropTour = (t) => answerTour(t, "no", t.trip ? "期間はこのままにします。もう提案しません" : "この旅は、もう提案しません");

/** 返事を日記に残す。「作らない」はその旅の、「まだ途中」はいま書いてある中の、いちばん後の日記に付ける */
async function answerTour(t, tour, message) {
  const today = todayKey();
  const id = (tour === "no" ? t.last : entries.filter((e) => e.date >= t.end && e.date <= today).sort(inOrder).at(-1)).id;
  const write = async (value) => {
    const { tour: was, ...rest } = entries.find((e) => e.id === id) ?? {};
    if (!rest.id) return null;
    const next = { ...rest, ...(value && { tour: value }), updatedAt: stamp(rest) };
    if (!(await attempt(() => db.put("entries", next)))) return null;
    entries = merge(entries, [next]);
    refresh();
    return { was };
  };
  const done = await write(tour);
  if (done) toast(message, "元に戻す", () => write(done.was));
}

/** 「ふりかえり」の、まだまとめていない旅 */
function renderTours(searching) {
  const list = searching ? [] : toursNow().toReversed();
  $("tour-list").hidden = !list.length;
  const row = (t) => {
    const box = el("div", "tour"), about = el("p", "", t.trip ? t.trip.title : spanText(t));
    about.append(el("small", "", t.trip ? `${spanText(t.trip)} → ${spanText(t)}` : [tourLength(t), ...tourPlaces(t.start, t.end)].join("・")));
    const no = button("text", t.trip ? `「${t.trip.title}」の期間はこのままにする` : `${tourDay(t.start)}からの旅は、まとめを作らない`, () => dropTour(t));
    const yes = button("text primary", t.trip ? `「${t.trip.title}」の期間を直す` : `${tourDay(t.start)}からの旅のまとめを作る`, () => makeTour(t));
    no.textContent = t.trip ? "そのまま" : "作らない";
    yes.textContent = t.trip ? "直す" : "作る";
    box.append(about, no, yes);
    return box;
  };
  const part = (title, some) => some.length ? [el("small", "", title), ...some.map(row)] : [];
  $("tour-list").replaceChildren(...part("まだまとめていない旅", list.filter((t) => !t.trip)), ...part("期間が日記と違うまとめ", list.filter((t) => t.trip)));
}

/** その期間によく出てくる地名。ふだんから書いている地名は除く */
function tourPlaces(start, end) {
  const bare = (name) => { const s = name.replace(/(?:駅|港|空港|温泉|城|市|町|海岸|公園)$/, ""); return s.length > 1 ? s : name; };
  const before = addDays(start, -60), usual = new Map(), here = new Map();
  for (const e of entries) {
    if (e.date < before || e.date > end) continue;
    for (const name of new Set(areasIn(e.text).map((x) => bare(x.name)))) {
      if (e.date >= start) here.set(name, (here.get(name) ?? 0) + 1);
      else usual.set(name, (usual.get(name) ?? new Set()).add(e.date));
    }
  }
  return [...here].filter(([name]) => (usual.get(name)?.size ?? 0) < 3).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([name]) => name);
}
function tourNames(start, end) {
  const places = tourPlaces(start, end);
  return places.length ? [`${places[0]}の旅`, ...places] : [];
}

/* カレンダーで、はじまりの日とおわりの日を押して作る */
function pickRange(key) {
  if (!ranging.start || ranging.closed) ranging = { start: key, end: key };
  else ranging = { start: key < ranging.start ? key : ranging.start, end: key < ranging.start ? ranging.start : key, closed: true };
  renderWeeks();
}
function renderRange() {
  document.body.classList.toggle("ranging", !!ranging);
  $("range-bar").hidden = !ranging;
  if (!ranging) return;
  const { start, end, closed } = ranging;
  $("range-ask").textContent = !start ? "はじまりの日を押してください" : !closed ? "おわりの日を押してください" : "この期間でまとめを作りますか？";
  $("range-days").textContent = !start ? "\u00a0" : start === end ? `${tourDay(start)}・日帰り` : `${tourDay(start)}〜${tourDay(end)}・${dayNumber(start, end)}日間`;
  $("range-go").disabled = !start;
}
function stopRange() { ranging = null; renderWeeks(); }
$("month-make").addEventListener("click", () => { ranging = {}; renderWeeks(); });
$("range-stop").addEventListener("click", stopRange);
$("range-go").addEventListener("click", () => {
  const { start, end } = ranging;
  stopRange();
  openTripEditor(null, toursNow().find((t) => t.start === start && t.end === end) ?? { start, end });
});
document.addEventListener("keydown", (e) => { if (ranging && e.key === "Escape" && !document.querySelector("dialog[open]")) stopRange(); });

$("open-trips").addEventListener("click", () => { dropWay(); $("unit-query").value = ""; tabAt = {}; renderUnits(); $("trips").showModal(); });
$("unit-query").addEventListener("input", () => { tabAt = {}; renderUnits(); });
$("unit-query").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) $("unit-query").blur(); });
$("new-trip").addEventListener("click", () => openTripEditor(null));
/** 訪れた回数を直している間だけ、日記ごとに「訪問に数えない」を出す */
function countVisits(on) {
  $("spot").classList.toggle("counting", on);
  renderSpot();
}
$("spot-count-done").addEventListener("click", () => countVisits(false));
$("trip-edit").addEventListener("click", () => openTripEditor(trips.find((t) => t.id === tripId)));

$("trip-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("trip-name").value.trim();
  const start = $("trip-start").value;
  const end = $("trip-end").value;
  if (!title) return toast("名前を入れてください。");
  const startTime = $("trip-start-time").value.slice(0, 5);
  const endTime = $("trip-end-time").value.slice(0, 5);
  if (end < start || (end === start && startTime && endTime && endTime < startTime)) return toast("「おわり」が「はじまり」より前になっています。");
  const isNew = tripId === null;
  const before = trips.find((t) => t.id === tripId);
  const trip = { id: tripId ?? newId(), title, start, end, ...(startTime && { startTime }), ...(endTime && { endTime }), ...(before?.cover && { cover: before.cover }), ...(ownCover(before) && { coverPhoto: before.coverPhoto }), ...(before?.towns && { towns: before.towns }), updatedAt: stamp(before) };
  if (!(await attempt(() => db.put("trips", trip)))) return;
  trips = [...trips.filter((t) => t.id !== trip.id), trip];
  $("trip-editor").close();
  refresh();
  if (isNew) openTrip(trip.id);
});

$("trip-delete").addEventListener("click", async () => {
  const trip = trips.find((t) => t.id === tripId);
  if (!trip || !(await attempt(() => db.remove("trips", trip.id)))) return;
  trips = trips.filter((t) => t.id !== trip.id);
  $("trip-editor").close();
  $("trip").close();
  refresh();
  toast("まとめを削除しました。日記は残っています。", "元に戻す", async () => {
    const back = revived(trip);
    if (!(await attempt(() => db.put("trips", back)))) return;
    trips = merge(trips, [back]);
    refresh();
  });
});

for (const b of document.querySelectorAll("[data-close]")) b.addEventListener("click", () => b.closest("dialog").close());

/* ---------- なおし（打ち間違いかもしれない所） ---------- */

// 候補は日記が持つ fixes: [{ from, to, kept, done }]。done は直した印。まだ並んでいる候補と合わせて、送る前に同じ間違いを見つける手がかりにもする。
// kept は前の版で「無視する」を選んだ印。いまは送る前と同じ skips に残す
const openFixes = (e) => (e.fixes ?? []).filter((f) => !f.kept && !f.done && e.text.includes(f.from) && !typoCheck.isOnlySpace(f) && !typoCheck.isSkipped(e.text, f, ignored()));
const sameFix = (a) => (b) => a.from === b.from && a.to === b.to;
/** 前に出した候補と同じか、「無視する」を選んだ所に重なる候補（言い方だけ変えたものなど） */
const alreadySeen = (e, f) => (e.fixes ?? []).some((x) => {
  if (sameFix(f)(x)) return true;
  const [a, b] = [e.text.indexOf(x.from), e.text.indexOf(f.from)];
  return x.kept && a >= 0 && a < b + f.from.length && b < a + x.from.length;
});
const withFixes = ({ fixes, ...e }, next) => ({ ...e, ...(next.length && { fixes: next }) });
const fixed = (e, f) => withFixes({ ...e, text: e.text.replace(f.from, () => f.to) }, [...e.fixes.filter((x) => !sameFix(f)(x)), { ...typoCheck.wide(f, e.text), done: true }]);
/** 「なおし」に並んでいる候補のうち、いま直したものと同じ間違いを、まとめて直した日記と、その件数 */
function fixSame(did) {
  let n = 0;
  const changed = !did.length ? [] : entries.flatMap((e) => {
    const next = openFixes(e).filter((g) => did.some((f) => typoCheck.isSameFix(e.text, g, f))).reduce((x, g) => (x.text.includes(g.from) ? (n++, fixed(x, g)) : x), e);
    return next === e ? [] : [next];
  });
  return [changed, n];
}

/** 日記をまとめて書き換えて保存する。そのあと別の直しが入っていなければ、元に戻せる */
async function changeEntries(changed, message) {
  const before = new Map(entries.map((e) => [e.id, e]));
  const next = changed.map((e) => ({ ...e, updatedAt: stamp(before.get(e.id)) }));
  if (!(await attempt(() => db.putAll({ entries: next })))) return;
  entries = merge(entries, next);
  refresh();
  toast(message, "元に戻す", async () => {
    const back = next.flatMap((n) => {
      const now = entries.find((e) => e.id === n.id);
      const old = before.get(n.id);
      return now?.text === n.text ? [{ ...withFixes(now, old.fixes), text: old.text, updatedAt: stamp(now) }] : [];
    });
    if (!(await attempt(() => db.putAll({ entries: back })))) return;
    entries = merge(entries, back);
    refresh();
  });
}

function renderFixes() {
  const words = unitWords();
  const list = entries.filter((e) => openFixes(e).length && (!words.length || matches(e.text, words))).sort((a, b) => inOrder(b, a));
  const n = list.reduce((sum, e) => sum + openFixes(e).length, 0);
  $("tab-fixes").hidden = !n && $("fixes-panel").hidden; // 直す所が無いときは、場所を取らない
  $("tab-fixes").textContent = words.length ? `なおし ${n}件` : n ? `なおし ${n}` : "なおし";
  $("fix-lead").textContent = n ? "打ち間違いかもしれない所です。「直す」で同じ間違いをまとめて直し、「無視する」でもう提案しません。どちらも、送る前の提案と共通です。別の言葉に直すときは、文章を押してください。"
    : words.length ? "当てはまる候補はありません。" : "打ち間違いの候補はありません。";
  $("fix-all").hidden = n < 2;
  $("fix-all").textContent = `${n}件をぜんぶ直す`;
  $("fix-all").onclick = () => changeEntries(list.map((e) => openFixes(e).reduce((x, f) => (x.text.includes(f.from) ? fixed(x, f) : x), e)), `${n}件を直しました`);
  $("fix-list").replaceChildren(...list.flatMap((e) => openFixes(e).map((f) => {
    const box = el("div", "fix");
    const head = el("small");
    head.append(...whereTags(e).map(([kind, label]) => el("span", `tag ${kind}`, label)), el("span", "", `${formatDate(e.date)} ${timeOf(e)}`));
    // 長い日記は、前後だけを見せる
    const at = e.text.indexOf(f.from);
    const front = [...e.text.slice(0, at)], back = [...e.text.slice(at + f.from.length)];
    const text = button("fix-text", "", () => openEditor(e));
    text.append(front.length > 30 ? "…" + front.slice(-24).join("") : front.join(""), el("del", "", f.from), el("ins", "", f.to || "（消す）"),
      back.length > 40 ? back.slice(0, 32).join("") + "…" : back.join(""));
    const row = el("div", "row");
    const keep = button("text", `「${f.from}」への提案を無視する`, async () => { if (await ignoreWord(f)) { renderTypos(); fitDraft(); renderFixes(); } });
    keep.textContent = "無視する";
    const fix = button("text primary", `「${f.from}」を「${f.to}」に直す`, () => { const [same, n] = fixSame([f]); changeEntries(same, n > 1 ? `同じ打ち間違い${n}件を直しました` : "直しました"); });
    fix.textContent = "直す";
    row.append(keep, fix);
    box.append(head, text, row);
    return box;
  })));
}

/* 設定の「送る前の打ち間違い」 */
function renderTypoPage() {
  const on = typoCheck.isOn();
  $("typo-brief").textContent = on ? "使っています" : "使っていません";
  if (!$("typo-page").open) return;
  $("typo-turn").textContent = on ? "使うのをやめる" : "使う";
  $("typo-turn").classList.toggle("primary", !on);
  const words = new Map([...skips].sort((a, b) => b.updatedAt - a.updatedAt).map((s) => [s.core, s.word]));
  for (const e of entries) for (const f of e.fixes ?? []) if (f.kept && !words.has(typoCheck.coreOf(f))) words.set(typoCheck.coreOf(f), f.from); // 前の版の「なおし」で無視したもの
  $("skips-title").hidden = !words.size;
  $("skips").replaceChildren(...[...words].map(([core, word]) => {
    const row = el("div", "row");
    const back = button("text", `「${word}」を、また提案する`, async () => {
      const saved = skips.find((s) => s.core === core), old = (f) => f.kept && typoCheck.coreOf(f) === core;
      const freed = entries.filter((e) => e.fixes?.some(old)).map((e) => ({ ...e, fixes: e.fixes.map((f) => (old(f) ? { from: f.from, to: f.to } : f)), updatedAt: stamp(e) }));
      if (saved && !(await attempt(() => db.remove("skips", saved.id)))) return;
      if (freed.length && !(await attempt(() => db.putAll({ entries: freed })))) return;
      skips = skips.filter((s) => s !== saved);
      if (freed.length) entries = merge(entries, freed);
      renderTypoPage();
      renderFixes();
    });
    back.textContent = "また提案する";
    row.append(el("span", "", word), back);
    return row;
  }));
}
$("open-typo").addEventListener("click", () => { $("typo-page").showModal(); renderTypoPage(); });
$("typo-turn").addEventListener("click", () => { typoCheck.turn(!typoCheck.isOn()); if (typoCheck.isOn()) typoCheck.readNames().catch(() => {}); renderTypoPage(); });
$("open-settings").addEventListener("click", renderTypoPage);

/* ---------- スポット ---------- */

const newSpot = (name) => ({ id: newId(), name, aliases: [], excluded: [], updatedAt: Date.now() });

function setSpots(next) {
  savedSpots = next;
  spotsFrom = null;
  updateSpots();
}
const addSpots = (added) => { if (added.length) setSpots([...savedSpots, ...added]); };

/** 日記かスポットが変わっていたら、場所の名前を見つけ直す。スポットを使う画面は、描く前に必ず呼ぶ（起動の直後は、まだ全部を探し終えていない） */
let spotsFrom = null, spotsCount = 0;
function updateSpots() {
  if (spotsFrom === entries && spotsCount === entries.length) return;
  spotsFrom = entries;
  spotsCount = entries.length;
  const shown = savedSpots.filter((s) => !s.hidden);
  setIndex(shown);
  spots = [...shown, ...findAuto(entries, savedSpots)];
}

/** 起動したとき。全部の日記から場所を探すのを待たずに、見せる日の分だけ探して一覧を出す */
function firstLook() {
  setIndex(savedSpots.filter((s) => !s.hidden));
  findAuto(entries.filter((e) => e.date === selected), savedSpots);
  draw();
}
/** 残りの日記からも場所を探す。画面が止まらないように、少しずつ進める */
async function findRest() {
  const bitByBit = async (work) => {
    let from = performance.now();
    for (const e of entries) {
      work(e);
      if (performance.now() - from < 12 || document.hidden) continue; // 裏に回ると待ち時間がのびるので、続けて済ませる
      await new Promise((done) => setTimeout(done));
      from = performance.now();
    }
  };
  await bitByBit(readPlaces);
  // ほかの日の日記から場所と分かった名前（「〇〇到着」と何度も書いた所）が、見せている日にもあれば描き直す
  const links = () => JSON.stringify(entries.filter((e) => e.date === selected).map((e) => spotsIn(e).map((x) => [x.from, x.to, x.spot.id])));
  const before = links();
  updateSpots();
  if (links() !== before) draw();
  renderBackupState();
  await bitByBit(spotsIn); // 「さがす」「ふりかえり」をはじめて開くときのために
  const recent = addDays(todayKey(), -TOUR_SPAN);
  await bitByBit((e) => { if (e.date >= recent) readTour(e); });
  toursReady = true;
  if (toursNow().length) {
    const box = $("timeline"), low = !newestFirst && selected === todayKey() && box.scrollTop + box.clientHeight >= box.scrollHeight - 24;
    draw();
    if (low) box.scrollTop = box.scrollHeight; // 今日のいちばん下を見ていたら、カードも見えるように
    if ($("trips").open) renderUnits();
  }
  if (typoCheck.isOn()) await typoCheck.readNames().catch(() => {}); // 読めなければ、日記だけを手本にする
  if (typoCheck.isOn()) await bitByBit(typoCheck.learn); // はじめて送るときに待たせないように
}

/** 書いたあとに、登録したことや何回目かを知らせる */
function announceSpots(entry, added) {
  if (added.length) {
    toast(`「${added.map((s) => s.name).join("」「")}」をスポットに登録しました`, "名前を直す", () => openSpotEditor(added[0].id));
    return;
  }
  const spot = spotsIn(entry)[0]?.spot;
  if (!spot || entry.date > todayKey()) return;
  const visits = visitsOf(spot);
  if (visits.length > 1 && visits[0].days[0] === entry.date) toast(`${spot.name}は${visits.length}回目。前回は${formatDate(visits[1].days[0])}`, "見る", () => openSpot(spot.id));
}

/** 同じ日に、別の場所をはさんでまた行ったようなら、その日の2回目として数えるかを聞く。答えなければ1回のまま */
function askAgain(entry, added) {
  if (added.length || entry.date > todayKey()) return;
  const day = entries.filter((e) => e.date === entry.date).sort(inOrder);
  const spot = [...new Set(spotsIn(entry).map((x) => x.spot))].find((s) => cameBack(s, entry, day));
  if (!spot) return;
  const visits = visitsOf(spot), now = visits.findIndex((v) => v.list.includes(entry));
  if (now < 0 || firstOf(visits[now]) === entry) return;
  const nth = visits.slice(now).filter((v) => v.days.includes(entry.date)).length + 1; // その日の何回目か
  const when = entry.date === todayKey() ? "今日" : dayText(entry.date);
  toast(`${spot.name}は、${when}もう書いています。\n${when}の${nth}回目として数えますか？`, `${nth}回目として数える`, async () => {
    if (await setAgain(spot.id, entry.id, true)) toast(`${when}の${nth}回目として数えました`, "元に戻す", () => setAgain(spot.id, entry.id, false));
  }, ["数えない", () => {}]);
}
/** この日記からを、別の1回として数えるか */
function setAgain(id, entryId, on) {
  const spot = spots.find((s) => s.id === id);
  if (!spot) return false;
  const { again = [], ...rest } = spot, next = [...again.filter((x) => x !== entryId), ...(on ? [entryId] : [])];
  return updateSpot({ ...rest, ...(next.length && { again: next }) });
}

/** 「@」を打っている間、登録済みの名前と「登録」を出す */
function suggestSpots(area, box) {
  const update = () => {
    const tag = document.activeElement === area && tagAt(area.value, area.selectionStart);
    if (!tag) { box.hidden = true; return; }
    updateSpots();
    const query = tag.query.trim();
    const words = toWords(query);
    const choose = async (name) => {
      await settleWords();
      area.setRangeText(name, tag.start, area.selectionStart, "end");
      area.dispatchEvent(new Event("input"));
      area.focus();
    };
    const items = spots
      .filter((s) => !words.length || [s.name, ...s.aliases].some((n) => matches(n, words)))
      .map((s) => ({ s, last: visitsOf(s)[0]?.days[0] ?? "" }))
      .sort((a, b) => b.last.localeCompare(a.last))
      .slice(0, 12)
      .map(({ s }) => {
        const b = button("", "", () => choose(s.name));
        b.textContent = s.name;
        return b;
      });
    if ([...query].length >= MIN_NAME && !findByName(query)) {
      const b = button("add", "", async () => {
        const spot = newSpot(query);
        if (!(await attempt(() => db.put("spots", spot)))) return;
        addSpots([spot]);
        choose(query);
        refresh();
      });
      b.textContent = `「${query}」を登録`;
      items.unshift(b);
    }
    keepKeyboard(...items);
    box.replaceChildren(...(items.length ? items : [el("small", "", "場所の名前を続けて書いてください")]));
    box.hidden = false;
  };
  for (const type of ["input", "keyup", "click", "focus"]) area.addEventListener(type, update);
  area.addEventListener("blur", () => setTimeout(update, 200));
}
suggestSpots($("draft"), $("draft-spots"));

/* 何も書いていないとき、この時間によく書くことばを出す。押すと欄に入り、そのまま送れる。自分の日記だけから、この端末の中で選ぶ */
const OFTEN_DAYS = 120, OFTEN_LEAST = 4;
const clockMinutes = (time) => { const [h, m] = time.split(":").map(Number); return h * 60 + m; };
function oftenWords() {
  const now = clockMinutes(nowTime()), from = addDays(todayKey(), -OFTEN_DAYS), count = new Map(), today = new Set(entries.filter((e) => e.date === todayKey()).map((e) => e.text));
  for (const e of entries) {
    if (e.date < from || !e.text || [...e.text].length > 10 || /[\n\d@]|https?:/.test(e.text) || today.has(e.text)) continue;
    const gap = Math.abs(clockMinutes(timeOf(e)) - now);
    if (Math.min(gap, 1440 - gap) <= 90) count.set(e.text, (count.get(e.text) ?? 0) + 1);
  }
  return [...count].filter(([, n]) => n >= OFTEN_LEAST).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w]) => w);
}
function renderOften() {
  const box = $("draft-often"), on = document.activeElement === $("draft") && !$("draft").value && !draftPhotos.list.length && selected === todayKey();
  const words = on ? oftenWords() : [];
  box.hidden = !words.length;
  box.replaceChildren(...words.map((w) => { const b = button("", "", () => { $("draft").value = w; $("draft").dispatchEvent(new Event("input", { bubbles: true })); $("draft").focus(); }); b.textContent = w; return b; }));
}
keepKeyboard($("draft-often"));
for (const type of ["focus", "blur", "input"]) $("draft").addEventListener(type, () => setTimeout(renderOften));
suggestSpots($("edit-text"), $("edit-spots"));

let spotSort = "recent", spotKind = "", spotArea = ""; // 並び順と、絞り込んでいる種類・県
const SPOT_KINDS = { station: "駅", stay: "宿", other: "そのほか" };
const kindOf = (s) => (s.name.endsWith("駅") ? "station" : isLodging(s.name) ? "stay" : "other");
/** 種類の札と、県の選択。選んだ県のものだけを返す */
function renderSpotFilters(all) {
  const areas = Map.groupBy(all, ({ s }) => areaOf(s));
  areas.delete("");
  if (!areas.has(spotArea)) spotArea = "";
  const there = areas.get(spotArea) ?? all;
  const option = (value, label) => Object.assign(el("option", "", label), { value });
  $("spot-area").replaceChildren(option("", "都道府県"), ...PREFS.filter((p) => areas.has(p)).map((p) => option(p, `${p} ${areas.get(p).length}`)));
  $("spot-area").value = spotArea;
  $("spot-area").parentElement.classList.toggle("on", !!spotArea);
  $("spot-kinds").replaceChildren(...[["", "すべて"], ...Object.entries(SPOT_KINDS).filter(([is]) => is === spotKind || there.some(({ s }) => kindOf(s) === is))].map(([is, label]) => {
    const b = button("", "", () => { spotKind = is; renderSpots(); });
    b.append(label, el("small", "", there.filter(({ s }) => !is || kindOf(s) === is).length));
    b.setAttribute("aria-pressed", spotKind === is);
    return b;
  }));
  return there;
}
function renderSpots() {
  const words = unitWords();
  const candidates = bySpot(words.length ? entries.filter((e) => hasAny(e.text, words)).sort(inOrder) : []);
  const all = spots
    .map((s) => ({ s, found: words.length ? searchUnit([s.name, ...s.aliases], candidates.get(s.id) ?? [], words) : undefined }))
    .filter((x) => x.found !== null)
    .map((x) => ({ ...x, visits: visitsOf(x.s) })).map((x) => ({ ...x, last: x.visits[0]?.days[0] ?? "" }));
  const kinds = renderSpotFilters(all);
  const list = kinds.filter(({ s }) => !spotKind || kindOf(s) === spotKind);
  const recent = (a, b) => b.last.localeCompare(a.last) || a.s.name.localeCompare(b.s.name, "ja");
  const order = spotSort === "recent" ? recent : (a, b) => b.visits.length - a.visits.length || recent(a, b);
  list.sort((a, b) => namedFirst(a, b) || order(a, b));
  $("sort-recent").setAttribute("aria-pressed", spotSort === "recent");
  $("sort-count").setAttribute("aria-pressed", spotSort === "count");
  const faces = new Map(); // スポット → いちばん新しい写真
  for (const e of entries.filter((x) => x.photos.length).sort(inOrder)) for (const x of spotsIn(e)) faces.set(x.spot.id, e.photos[0]);
  $("spot-list").replaceChildren(...(list.length ? list.map(({ s, visits, last, found }) => {
    const row = button("trip-row spot", "", () => { openSpot(s.id); showHits($("spot-days"), words); });
    const box = el("div", "", s.name);
    box.append(el("small", "", [areaOf(s), last ? `前回 ${formatDate(last)}` : "まだ訪れていません"].filter(Boolean).join("・")));
    if (found?.hits.length && !found.named) box.append(hitNote(found));
    const face = faces.get(s.id);
    const pic = el("span", "spot-face");
    if (face) pic.append(thumbImage(face)); else pic.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 21s-6.500-5.700-6.500-11a6.500 6.500 0 0 1 13 0c0 5.300-6.500 11-6.500 11z"/><circle cx="12" cy="10" r="2.300"/></svg>';
    row.prepend(pic);
    row.append(box, el("b", "", `${visits.length}回`));
    return row;
  }) : [el("p", "", words.length ? "当てはまるスポットはありません。" : "日記に駅・公園・お店などの名前を書くと、自動でここに並びます。「@箱根湯本駅」のように書けば、どんな名前でも登録できます。")]));
  return list.length;
}

const shortDate = (key) => formatDate(key).replace(/\(.\)$/, "");

function renderSpot() {
  updateSpots();
  const spot = spots.find((s) => s.id === spotId);
  if (!spot) return $("spot").close();
  const today = todayKey();
  const visits = visitsOf(spot), days = [...new Set(visits.flatMap((v) => v.days))].sort().reverse();
  const starts = new Set(visits.map(firstOf)); // それぞれの訪問の、はじめの日記
  $("spot-title").textContent = spot.name;
  $("spot-auto").hidden = !spot.auto;
  const fact = (label, value, note) => {
    const box = el("div");
    const dd = el("dd");
    dd.append(...value.split(/(?<=年)/).flatMap((s, i) => (i ? [el("wbr"), s] : [s]))); // 幅が足りないときは、「年」のあとで折り返す
    if (note) dd.append(el("small", "", note));
    box.append(el("dt", "", label), dd);
    return box;
  };
  const ago = days.length ? dayNumber(days[0], today) - 1 : 0;
  $("spot-facts").replaceChildren(
    fact("訪れた回数", `${visits.length}回`),
    fact("はじめて", days.length ? shortDate(days.at(-1)) : "—"),
    fact("前回", days.length ? shortDate(days[0]) : "—", days.length ? (ago ? `${ago}日前` : "今日") : ""));
  renderSpotPref(spot);
  const nodes = [];
  let day;
  const list = entries.filter((e) => mentions(e, spot)).sort((a, b) => b.date.localeCompare(a.date) || inOrder(a, b));
  if (list.length && !$("spot").classList.contains("counting")) {
    const fix = button("fix-count", "", () => countVisits(true));
    fix.textContent = "数え直す";
    $("spot-facts").querySelector("dd").append(fix);
  }
  for (const e of list) {
    if (e.date !== day) {
      day = e.date;
      const heading = button("trip-day", "", () => goToDay(e.date));
      heading.textContent = formatDate(day);
      const nth = visits.flatMap((v, i) => (v.days.includes(day) ? [visits.length - i] : [])).reverse().join("・"); // 同じまとめの日は同じ回、1日に2回行った日は「4・5回目」
      heading.append(el("small", "", days.includes(day) ? `${nth}回目` : day > today ? "これから" : "数えない"));
      nodes.push(heading);
    }
    const row = entryRow(e);
    const excluded = spot.excluded.includes(e.id);
    row.classList.toggle("not-visit", excluded);
    nodes.push(row);
    if (e.date <= today) {
      const toggle = button("count-toggle", "", () => updateSpot({
        ...spot, excluded: excluded ? spot.excluded.filter((id) => id !== e.id) : [...spot.excluded, e.id],
      }));
      toggle.textContent = excluded ? "訪問に数える" : "訪問に数えない";
      const again = !!spot.again?.includes(e.id), toggles = el("div", "count-toggles");
      toggles.append(toggle);
      if (!excluded && (again || !starts.has(e))) {
        const more = button("count-toggle", "", () => setAgain(spot.id, e.id, !again));
        more.textContent = again ? "前と同じ1回にする" : "別の1回として数える";
        toggles.append(more);
      }
      nodes.push(toggles);
    }
  }
  $("spot-days").replaceChildren(...(nodes.length ? nodes : [el("p", "", "この場所が出てくる日記はまだありません。")]));
}

/** 県の見当と、その理由。違っていれば、その場で選び直せる */
function renderSpotPref(spot) {
  const select = $("spot-pref").querySelector("select");
  const box = prefsOfSpots(entries.filter((e) => mentions(e, { ...spot }))).get(spots.find((s) => s.id === spot.id)) ?? null;
  const best = spot.pref ? null : [...(box?.prefs ?? [])].sort((a, b) => b[1].count - a[1].count)[0];
  const option = (value, label) => { const o = el("option", "", label); o.value = value; return o; };
  select.replaceChildren(option("", best ? `${best[0]}（たぶん）` : spot.pref ? "おまかせに戻す" : "わかりません"), ...PREFS.map((p) => option(p, p)));
  select.value = spot.pref ?? "";
  $("spot-pref-why").textContent = best ? `${best[1].why}があるため` : "";
  $("spot-pref").classList.toggle("maybe", !spot.pref);
}
$("spot-pref").querySelector("select").addEventListener("change", (e) => {
  const spot = spots.find((s) => s.id === spotId);
  if (!spot) return;
  const { pref, ...rest } = spot;
  updateSpot(e.target.value ? { ...rest, pref: e.target.value } : rest);
});

async function updateSpot(spot) {
  const { auto, ...rest } = spot; // 自動で見つけたものは、手を加えたときに登録する
  const next = { ...rest, updatedAt: stamp(spot) };
  if (!(await attempt(() => db.put("spots", next)))) return false;
  setSpots(merge(savedSpots, [next]));
  refresh();
  return true;
}

function openSpot(id) {
  spotId = id;
  $("spot").classList.remove("counting");
  renderSpot();
  if (!$("spot").open) $("spot").showModal();
  $("spot").scrollTop = 0;
}

function openSpotEditor(id) {
  const spot = spots.find((s) => s.id === id);
  if (!spot) return;
  spotId = id;
  $("spot-name").value = spot.name;
  $("spot-aliases").value = spot.aliases.join("、");
  $("spot-editor").showModal();
}
$("spot-edit").addEventListener("click", () => openSpotEditor(spotId));

$("spot-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const spot = spots.find((s) => s.id === spotId);
  const [name, ...aliases] = [...new Set([$("spot-name").value, ...$("spot-aliases").value.split(/[、,，]/)].map((n) => n.trim()).filter(Boolean))];
  if (!$("spot-name").value.trim()) return toast("名前を入れてください。");
  if ([name, ...aliases].some((n) => [...n].length < MIN_NAME)) return toast(`名前は${MIN_NAME}文字以上にしてください。`);
  if (!spot) { $("spot-editor").close(); return toast("このスポットは、ほかの端末で削除されました。"); }
  const taken = [name, ...aliases].map(findByName).find((s) => s && !s.auto && s.id !== spot.id);
  if (taken) return toast(`その名前は「${taken.name}」で使われています。`);
  // 名前を変えたことで、つながっていた日記が外れてしまうなら、前の名前も呼び方として残す
  if (name !== spot.name && !aliases.includes(spot.name)) {
    const words = [name, ...aliases].map((n) => toWords(n));
    if (entries.some((x) => mentions(x, spot) && !words.some((w) => matches(x.text, w)))) aliases.push(spot.name);
  }
  if (await updateSpot({ ...spot, name, aliases })) $("spot-editor").close();
});

/** 場所の一覧から外す。日記に名前があればまた見つかるので、「場所ではない」という控えを残す */
async function dropSpot(spot, message) {
  const hidden = { id: spot.id, name: spot.name, aliases: [], excluded: [], hidden: true, updatedAt: stamp(spot) };
  if (!(await attempt(() => db.put("spots", hidden)))) return;
  setSpots(merge(savedSpots, [hidden]));
  if ($("spot-editor").open) $("spot-editor").close();
  if ($("spot").open) $("spot").close();
  refresh();
  toast(message, "元に戻す", async () => {
    const { auto, ...rest } = spot;
    const back = { ...rest, updatedAt: stamp(hidden) };
    if (auto ? !(await attempt(() => db.remove("spots", spot.id))) : !(await attempt(() => db.put("spots", back)))) return;
    setSpots(auto ? savedSpots.filter((s) => s.id !== spot.id) : merge(savedSpots, [back]));
    refresh();
  });
}
$("spot-delete").addEventListener("click", () => {
  const spot = spots.find((s) => s.id === spotId);
  if (spot) dropSpot(spot, "スポットを削除しました。日記は残っています。");
});
$("spot-not").addEventListener("click", () => {
  const spot = spots.find((s) => s.id === spotId);
  if (spot) dropSpot(spot, `「${spot.name}」は、もう場所として出しません。日記は残っています。`);
});

$("sort-recent").addEventListener("click", () => { spotSort = "recent"; renderSpots(); });
$("sort-count").addEventListener("click", () => { spotSort = "count"; renderSpots(); });
$("spot-area").addEventListener("change", (e) => { spotArea = e.target.value; renderSpots(); });
const TABS = ["trips", "photos", "links", "spots", "stars", "fixes"];
let tabNow = "trips", tabAt = {}; // いま開いているタブと、タブごとに見ていた位置
for (const which of TABS) {
  $(`tab-${which}`).addEventListener("click", () => {
    const box = $("trips"), at = box.scrollTop;
    tabAt[tabNow] = at;
    tabNow = which;
    for (const w of TABS) {
      $(`${w}-panel`).hidden = w !== which;
      $(`tab-${w}`).setAttribute("aria-pressed", w === which);
    }
    if (which === "photos") renderPhotos();
    if (which === "links") renderLinks();
    if (which === "stars") renderStars();
    // タブが上に止まっているときは、止まったまま前に見ていた所へ。まだ上にいるときは動かさない
    const query = $("unit-query"), stuck = query.offsetTop + query.offsetHeight - box.querySelector(".sheet-head").offsetHeight;
    if (at >= stuck) box.scrollTop = Math.max(stuck, tabAt[which] ?? 0);
  });
}

/* ---------- 同じ日を、年ごとに ---------- */

/** その日の文。💩の記録は、その日の見出しにならないように、うしろへ回す */
const textsOf = (list) => [...list.filter((e) => !e.text.includes(POOP)), ...list.filter((e) => e.text.includes(POOP))].map((e) => brief(e.text)).filter(Boolean);

/* 1日を1行で表すとき。トピックがあればそれを、無ければ出来事らしい文を出す。「起きた」「夕飯」のように毎日書くこと・💩・金額ばかりの文は後ろにする */
const ROUTINE = /^(?:就寝|目覚め|(?:朝|昼|夕|晩|夜)(?:食|飯)|テレビ見|歯みがき|歯磨き)/;
const telling = (text) => weight(text) - (ROUTINE.test(text) ? 1 : 0) + Math.min(text.length, 30) / 40; // 同じくらいなら、くわしく書いた文
const tellingFirst = (list) => list.filter((e) => e.text).map((e) => [e, telling(brief(e.text).replace(/^\d{1,2}[:：]\d{2}\s*/, ""))]).sort((a, b) => b[1] - a[1]).map(([e]) => e);
const headlineOf = (day, list) => topicOf(day) || brief(tellingFirst(list)[0]?.text ?? "");

/** 「今日と同じ日」。何年分かあるときは、年ごとの札を横に並べる */
const monthDay = (key) => dayText(key).replace(/\(.*/, ""); // 「12月27日」
function yearStrip(days) {
  const box = el("section", "strip");
  const head = el("h3", "", `${selected === todayKey() ? "今日" : monthDay(selected)}と同じ日`);
  const all = button("", "", () => openSameDay(selected));
  all.textContent = `${days.length}年分を読む`;
  head.append(all);
  const row = el("div", "strip-row");
  row.append(...days.map((d) => {
    const list = entries.filter((e) => e.date === d).sort(inOrder);
    const b = button("", `${formatDate(d)} ${amount(list)}`, () => openSameDay(selected, d));
    const pic = el("span", "pic"), face = faceOf(d);
    pic.append(face ? thumbImage(face) : el("q", "", headlineOf(d, list)));
    b.append(pic, el("strong", "", `${d.slice(0, 4)}年`), el("small", "", face ? headlineOf(d, list) : `日記${list.length}件`));
    return b;
  }));
  box.append(head, row);
  return box;
}

/** まとめの名前。near の中に同じ名前がほかにもあるときだけ、いつのものかを添える */
function tripName(t, near = trips) {
  const name = el("span", "", t.title), [y, m] = t.start.split("-").map(Number);
  if (near.some((x) => x.id !== t.id && x.title === t.title)) name.append(el("small", "since", `${near === trips ? `${y}年` : ""}${m}月`));
  return name;
}
let sameDay = ""; // 「12-27」のような月日
function renderSameDay() {
  const thisYear = Number(todayKey().slice(0, 4));
  $("sameday-title").textContent = monthDay(`2024-${sameDay}`);
  const days = [...writtenDays()].filter((d) => d.slice(5) === sameDay).sort().reverse();
  $("sameday-list").replaceChildren(...(days.length ? days.map((d) => {
    const list = entries.filter((e) => e.date === d).sort(inOrder);
    const ago = thisYear - Number(d.slice(0, 4));
    const box = button("same", "", () => goToDay(d));
    box.dataset.day = d;
    const head = el("div", "same-head");
    const trip = tripsOn(d)[0];
    head.append(el("b", "", `${d.slice(0, 4)}年`), el("span", "", [ago > 0 ? `${ago}年前` : ago ? "これから" : "今年", `${WEEKDAYS[fromKey(d).getDay()]}曜日`].join("・")));
    if (trip) head.append(el("span", "tag in-trip", trip.title));
    box.append(head);
    const face = faceOf(d);
    if (face) box.append(thumbImage(face));
    const topic = topicOf(d);
    if (topic) box.append(topicLine(topic));
    const texts = tellingFirst(list).filter((e) => brief(e.text) !== topic).slice(0, topic ? 2 : 3).sort(inOrder); // トピックと同じ文は、くり返さない
    box.append(...texts.map((e) => { const p = el("p"); p.append(el("small", "", timeOf(e)), el("span", "", brief(e.text))); return p; }));
    const rest = list.length - texts.length;
    if (rest) box.append(el("small", "more", texts.length ? `ほか${rest}件` : amount(list)));
    return box;
  }) : [el("p", "none", "この日の日記は、まだありません。")]));
}
/** day と同じ月日の日記を、年ごとに並べて開く。at は、はじめに見せる日 */
function openSameDay(day, at) {
  sameDay = day.slice(5);
  renderSameDay();
  $("sameday").showModal();
  $("sameday").scrollTop = 0;
  if (at) $("sameday-list").querySelector(`[data-day="${at}"]`)?.scrollIntoView();
}
for (const [id, n] of [["prev", -1], ["next", 1]]) $(`sameday-${id}`).addEventListener("click", () => {
  sameDay = addDays(`2024-${sameDay}`, n).slice(5); // うるう年で数えて、2月29日も通る
  renderSameDay();
  $("sameday").scrollTop = 0;
});

/* ---------- 手書きの日記に書き写す ---------- */

let copyDay = "", copyTop = 0; // 開いている日と、読んでいた位置。写真を見に戻っても、続きから書けるように
$("open-copying").addEventListener("click", () => openCopying(selected));
const COPIED_KEY = "nikki-copied"; // 日ごとの「ここまで写した」。{ 日付: 日記の id }。この端末だけに置く
const COPIED_DAYS = 400;
function copiedDays() {
  try { return JSON.parse(localStorage.getItem(COPIED_KEY)) ?? {}; } catch { return {}; }
}
/** 押した行までを「写した」にする。同じ行をもう一度押したら外す */
function markCopied(id) {
  const { [copyDay]: before, ...rest } = copiedDays();
  const all = before === id ? rest : { ...rest, [copyDay]: id };
  keepSetting(COPIED_KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-COPIED_DAYS))));
  showCopied();
}
/** この2週間で、写しかけのまま残っている日 [[日付, 残りの件数]]。写し始めた日より前は数えない */
function uncopied() {
  const marks = copiedDays(), first = Object.keys(marks).sort()[0];
  if (!first) return [];
  const from = [first, addDays(todayKey(), -14)].sort()[1];
  return [...Map.groupBy(entries.filter((e) => e.date >= from && e.date < todayKey() && e.date !== copyDay), (e) => e.date)]
    .map(([d, list]) => [d, list.length - 1 - list.sort(inOrder).findIndex((e) => e.id === marks[d])]).filter(([, n]) => n > 0).sort(([a], [b]) => a.localeCompare(b)).slice(-3);
}
/** 写した所に線を引き、そこまでを薄くする */
function showCopied() {
  const box = $("copying-text"), id = copiedDays()[copyDay];
  box.querySelector(".copied")?.remove();
  const rows = [...box.querySelectorAll(":scope > [data-id]")], at = rows.findIndex((row) => row.dataset.id === id), rest = rows.length - at - 1;
  rows.forEach((row, i) => row.classList.toggle("done", i <= at));
  box.querySelector(".uncopied")?.remove();
  const rest7 = uncopied();
  if (rest7.length) {
    const line = el("p", "uncopied");
    line.append("写し残し", ...rest7.map(([d, n]) => { const b = button("", `${formatDate(d)}の写し残し${n}件へ`, () => { moveCopying(d); toCopied(); }); b.append(`${fromKey(d).getMonth() + 1}/${fromKey(d).getDate()}(${WEEKDAYS[fromKey(d).getDay()]})`, el("small", "", `${n}件`)); return b; }));
    box.prepend(line);
  }
  rows[at]?.after(el("p", "copied", rest ? `ここまで写した・あと${rest}件` : "この日は、全部写しました"));
}
/** 写した所の続きから見せる。まだ写していなければ、いちばん上から */
function toCopied() {
  const box = $("copying-text"), line = box.querySelector(".copied");
  box.scrollTop = line ? line.offsetTop - box.offsetTop - box.clientHeight * 0.3 : 0;
}
$("copying-text").addEventListener("click", (e) => {
  const row = e.target.closest("[data-id]");
  if (row && !e.target.closest("button") && !String(getSelection())) markCopied(row.dataset.id);
});
/** 前後の、日記のある日 */
function copyBeside(way) {
  const days = [...writtenDays()].sort();
  return way < 0 ? days.findLast((d) => d < copyDay) : days.find((d) => d > copyDay);
}
/** 開いたまま、ほかの日へ移る。後ろの一覧も同じ日にして、閉じたときに、最後に見ていた日にいるようにする */
function moveCopying(day) {
  copyDay = day;
  if (day !== selected) select(day);
  renderCopying();
}
function turnCopying(way) {
  moveCopying(copyBeside(way) ?? copyDay);
  toCopied();
}
for (const [name, way] of [["prev", -1], ["next", 1]]) $(`copying-${name}`).addEventListener("click", () => turnCopying(way));
let turnSpan = false; // 出費の週・月・年の上で払っているか
sideTurn($("copying-text"), $("copying-sign"), {
  usable: (at) => { turnSpan = spentSpan !== "day" && !!at.closest(".money"); return true; },
  name: (way) => { const d = turnSpan ? spentBeside(way) : copyBeside(way); return d && (turnSpan ? spanName(d) : d === todayKey() ? "今日" : dayText(d)); },
  go: (way) => { if (turnSpan) moveSpent(spentBeside(way)); else turnCopying(way); },
});
/** その日の文を、朝から順に1件1行で並べる。時刻は左にそろえる。書いたことばは変えず、文の中の改行だけ空きに替える（長いURLはサイトの名前にする）。
    写真も、その時刻の所に小さく挟む。文に書いていないこと（買った駅弁など）を、書き忘れないように */
function renderCopying() {
  const list = entries.filter((e) => e.date === copyDay).sort(inOrder);
  if (!list.length) return $("copying").close();
  $("copying-title").textContent = formatDate(copyDay);
  const run = list.flatMap((e) => e.photos.map((_, i) => [e, i])); // 大きく見たら、その日の写真を続けてめくれる
  $("copying-text").replaceChildren(...list.map((e) => {
    const text = brief(e.text).trim().replace(/\s*\n\s*/g, "\u3000");
    const time = timeOf(e);
    const photos = e.photos.map((p, i) => {
      const b = button("", `${time}の写真${i + 1}を大きく見る`, () => openViewer(e, i, run));
      b.append(thumbImage(p));
      return b;
    });
    const row = el("div");
    // 文が時刻で始まっていても、そのまま全部出す（「13:10〜天皇杯」の時刻を左の時刻と重ねて省くと、文が欠けて見える）
    row.append(el("small", "", time), text);
    // 写真は文の下にまとめ、左端をそろえて並べる（文の横に続けると、2枚目から次の段に落ちて散らばる）
    if (photos.length) {
      const shots = el("div", "shots");
      shots.append(...photos);
      row.append(shots);
      row.classList.toggle("only", !text); // 写真だけの記録は、時刻の横から並べる
    }
    row.dataset.id = e.id;
    return row;
  }), ...spentPart(list), ...poopPart(list));
  $("copying-text").prepend(...weatherFor(copyDay, trips.toSorted((a, b) => a.start.localeCompare(b.start)).find((t) => t.start <= copyDay && copyDay <= t.end)));
  if (topicOf(copyDay)) { const top = el("section", "topic-top"); top.append(el("small", "", topicName(copyDay)), topicLine(topicOf(copyDay))); $("copying-text").prepend(top); }
  $("copying-text").append(...weatherCredit());
  $("copying-prev").disabled = !copyBeside(-1);
  $("copying-next").disabled = !copyBeside(1);
  for (const [id, part] of [["to-money", ".money"], ["to-poop", ".poop"]]) $(id).hidden = !$("copying-text").querySelector(part);
  showTotals(list);
  showCopied();
}
/** 日付の左にその日の出費の合計、右に💩の回数。押すと下の内訳へ移る。0の日も、週や月を見に行けるように出しておく */
function showTotals(list) {
  const yen = yenSum(spentOn(copyDay).filter((r) => !r.out)), times = list.filter(isPoop).length;
  $("to-money").replaceChildren(yen.toLocaleString("ja-JP"), el("small", "", "円"));
  $("to-money").style.setProperty("--long", 1.2 + String(yen).length * 0.65 + (yen >= 1e6 ? 0.3 : 0)); // 何文字分の幅か。大きな金額は、日付を押しのけないように字を小さくする
  $("to-money").setAttribute("aria-label", `この日の出費 ${yenText(yen)}`);
  $("to-money").classList.toggle("zero", !yen);
  $("to-poop").replaceChildren(el("i", "", POOP), `×${times}`);
  $("to-poop").setAttribute("aria-label", `この日の${POOP} ${times}回`);
  $("to-poop").classList.toggle("zero", !times);
}
/* ---------- その日の出費（家計簿へ書き写すため） ---------- */

const yenText = (n) => `${n.toLocaleString("ja-JP")}円`;
/** その日の出費。自分で直した分（e.spent）を当て、前に直したのと同じ名前なら、ジャンルも同じにする */
const spentNames = () => new Map(entries.filter((e) => e.spent).sort((a, b) => a.updatedAt - b.updatedAt).flatMap((e) => e.spent.filter((s) => s.genre && !GENRES.includes(s.name)).map((s) => [s.name, s.genre]))); // 名前の無い出費は、ジャンル名が名前になっている。それを直しても、ほかの日には広げない
function spentOf(list, known = spentNames()) {
  const byId = new Map(list.map((e) => [e.id, e]));
  return readMoney(list.map((e) => ({ id: e.id, time: timeOf(e), text: ownWords(e.text) }))).map((r) => {
    const mine = byId.get(r.id).spent?.find((s) => s.at === r.at);
    return { ...r, genre: mine?.genre ?? known.get(r.name) ?? r.genre, out: mine?.out ?? !!r.doubt, why: mine?.out ? "自分で外しました" : r.doubt };
  });
}
const SPENT_SPANS = { day: "日", week: "週", month: "月", year: "年" };
let spentSpan = "day";
/** 日付 → その日の出費。何日分も足すので、読んだ日は覚えておく（日記が変わるまで） */
let spentMemo = {};
function spentOn(day) {
  if (spentMemo.entries !== entries || spentMemo.size !== entries.length) spentMemo = { entries, size: entries.length, known: spentNames(), days: Map.groupBy(entries, (e) => e.date), rows: new Map() };
  if (!spentMemo.rows.has(day)) spentMemo.rows.set(day, spentOf((spentMemo.days.get(day) ?? []).toSorted(inOrder), spentMemo.known));
  return spentMemo.rows.get(day);
}
const yenSum = (rows) => rows.reduce((a, r) => a + r.yen, 0);
/** 名前・棒・金額の行。押せるものは go を渡す */
function yenRows(items, top = Math.max(1, ...items.map(([, yen]) => yen))) {
  const box = el("div", "yen-rows");
  for (const [name, yen, go, on] of items) {
    const row = go ? button("", `${name} ${yenText(yen)}`, go) : el("div");
    const bar = el("i", "yen-bar"), fill = el("i");
    fill.style.width = `${(yen / top) * 100}%`;
    bar.append(fill);
    row.append(el("span", "", name), bar, el("b", "", yen ? yenText(yen) : "−"));
    if (go && !yen) row.disabled = true;
    row.classList.toggle("on", !!on);
    box.append(row);
  }
  return box;
}
const byGenre = (rows) => GENRES.map((g) => [g, yenSum(rows.filter((r) => r.genre === g))]).filter(([, yen]) => yen);
const spanName = (d) => { const [from, to] = poopDays(spentSpan, d), y = from.slice(0, 4); return { week: `${dayText(from)}〜${dayText(to)}`, month: `${y}年${Number(from.slice(5, 7))}月`, year: `${y}年` }[spentSpan]; };
/** 前後の、日記のある週・月・年の日 */
function spentBeside(way) {
  const [from, to] = poopDays(spentSpan, copyDay), written = [...writtenDays()].sort();
  return way < 0 ? written.findLast((d) => d < from) : written.find((d) => d > to && d <= todayKey());
}
function moveSpent(d) { moveCopying(d); showPart(".money"); }
/** 週・月・年の出費。日や月を押すと、そこへ移る */
function spentLong(box) {
  const [from, to] = poopDays(spentSpan, copyDay), days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const rows = days.flatMap((d) => (d <= todayKey() ? spentOn(d) : [])), counted = rows.filter((r) => !r.out), left = rows.length - counted.length;
  const on = (d) => yenSum(spentOn(d).filter((r) => !r.out));
  const head = el("div", "span-head");
  for (const [way, d, label] of [[-1, spentBeside(-1), "前"], [1, spentBeside(1), "次"]]) {
    const b = button("step", `${label}の${SPENT_SPANS[spentSpan]}`, () => moveSpent(d));
    b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${way < 0 ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7"}"/></svg>`;
    b.disabled = !d;
    head.append(b);
  }
  head.firstChild.after(el("h3", "", spanName(copyDay)));
  const sum = el("p", "span-sum");
  sum.append("合計 ", el("b", "", yenText(yenSum(counted))));
  const open = (d) => () => { spentSpan = "day"; moveSpent(d); };
  const shape = {
    week: () => [yenRows(days.map((d) => [`${fromKey(d).getDate()}日(${WEEKDAYS[fromKey(d).getDay()]})`, d > todayKey() ? 0 : on(d), open(d), d === copyDay]))],
    month: () => {
      const grid = el("div", "yen-month");
      grid.append(...WEEKDAYS.map((w) => el("span", "", w)), ...Array.from({ length: fromKey(from).getDay() }, () => el("span")));
      for (const d of days) {
        const yen = d > todayKey() ? 0 : on(d), b = button(d === copyDay ? "on" : "", `${dayText(d)} ${yenText(yen)}`, open(d));
        b.append(el("span", "", fromKey(d).getDate()), el("b", "", yen ? yen.toLocaleString("ja-JP") : ""));
        b.disabled = !yen;
        grid.append(b);
      }
      return [grid];
    },
    year: () => [yenRows(Array.from({ length: 12 }, (_, i) => {
      const inside = days.filter((d) => Number(d.slice(5, 7)) === i + 1), last = inside.findLast((d) => spentMemo.days.has(d));
      return [`${i + 1}月`, inside.reduce((a, d) => a + (d > todayKey() ? 0 : on(d)), 0), () => { spentSpan = "month"; moveSpent(last); }, copyDay.startsWith(inside[0].slice(0, 7))];
    }))],
  }[spentSpan]();
  const genres = byGenre(counted);
  box.append(head, sum, ...shape, ...(genres.length ? [el("h4", "part", "ジャンル"), yenRows(genres)] : []),
    el("p", "", `${{ week: "日", month: "日", year: "月" }[spentSpan]}を押すと、その${{ week: "日", month: "日", year: "月" }[spentSpan]}の出費が出ます${left ? `。渡した・売れたなど、合計に入れていないものが${left}件あります` : ""}`), ...copySpent());
}
/** 表計算や家計簿に貼れる形（日付・ジャンル・品名・店・金額をタブで区切る）でコピーする */
function copySpent() {
  const [from, to] = poopDays(spentSpan, copyDay), lines = [];
  for (let d = from; d <= to && d <= todayKey(); d = addDays(d, 1)) for (const r of spentOn(d)) if (!r.out) lines.push([d.replaceAll("-", "/"), r.genre, r.name, r.shop ?? "", r.yen].join("\t"));
  const b = button("text wide", "", async () => {
    try { await navigator.clipboard.writeText(lines.join("\n")); toast(`出費${lines.length}件をコピーしました。家計簿や表計算に貼れます`); } catch { toast("コピーできませんでした。"); }
  });
  b.textContent = `${{ day: "この日", week: "この週", month: "この月", year: "この年" }[spentSpan]}の出費をコピー`;
  return lines.length ? [b] : [];
}
function spentTabs() {
  const tabs = el("div", "spans");
  for (const [span, name] of Object.entries(SPENT_SPANS)) {
    const b = button("", `${name}ごとの出費`, () => { spentSpan = span; renderCopying(); showPart(".money"); $("copying-text").querySelector(".money [aria-pressed=true]")?.focus({ preventScroll: true }); });
    const [from, to] = poopDays(span, copyDay);
    let yen = 0;
    for (let d = from; d <= to && d <= todayKey(); d = addDays(d, 1)) yen += yenSum(spentOn(d).filter((r) => !r.out));
    b.setAttribute("aria-label", `${name}ごとの出費 ${yenText(yen)}`);
    b.append(el("span", "", name), el("b", "", yen < 1e5 ? yenText(yen) : `約${Math.round(yen / 1e4).toLocaleString("ja-JP")}万円`)); // 幅に収まるように、10万円からは丸める
    b.setAttribute("aria-pressed", String(span === spentSpan));
    tabs.append(b);
  }
  return tabs;
}
function spentPart(list) {
  if (!spentOn(copyDay).length && !entries.some((e) => /[円¥]/.test(e.text))) return []; // 金額を一度も書いていなければ、出さない
  if (spentSpan !== "day") {
    const box = el("section", "money");
    box.append(el("h3", "title", "出費"), spentTabs());
    spentLong(box);
    return [box];
  }
  const rows = spentOn(copyDay);
  const sum = (of) => yenText(of.reduce((a, r) => a + r.yen, 0));
  const heading = (tag, name, of) => { const h = el(tag); h.append(el("span", "", name), el("b", "", sum(of))); return h; };
  const line = (r, more) => {
    const b = button("spent", "", () => askSpent(r)), name = el("span", "", r.name);
    if (more) name.append(el("i", "", more));
    b.append(el("small", "", r.time), name, el("b", "", yenText(r.yen)));
    return b;
  };
  const counted = rows.filter((r) => !r.out), left = rows.filter((r) => r.out);
  const box = el("section", "money");
  box.append(el("h3", "title", "出費"), spentTabs(), heading("h3", "この日の出費", counted));
  for (const g of GENRES) {
    const of = counted.filter((r) => r.genre === g);
    if (of.length) box.append(heading("h4", g, of), ...of.map((r, i) => line(r, r.shop !== of[i - 1]?.shop ? r.shop : ""))); // 同じ店が続くときは、店の名前は1回だけ
  }
  if (left.length) {
    box.append(el("h4", "left", "合計に入れていないもの"), ...left.map((r) => line(r, r.why)));
  }
  if (rows.length) box.append(el("p", "", "押すと、ジャンルや、合計に入れるかを直せます"), ...copySpent());
  return [box];
}
let asked = null; // 直そうとしている出費
function askSpent(r) {
  asked = r;
  $("spent-name").textContent = r.name;
  $("spent-sum").textContent = `${r.time}\u3000${yenText(r.yen)}`;
  $("spent-genres").replaceChildren(...GENRES.map((g) => {
    const b = button("", "", () => setSpent({ genre: g, out: false }, `「${g}」にしました`));
    b.textContent = g;
    b.setAttribute("aria-pressed", String(!r.out && g === r.genre));
    return b;
  }));
  $("spent-out").textContent = r.out ? "この日の合計に入れる" : "この日の合計から外す";
  $("spent-sheet").showModal();
}
$("spent-out").addEventListener("click", () => setSpent({ out: !asked.out }, asked.out ? "合計に入れました" : "合計から外しました"));
$("spent-sheet").addEventListener("click", (e) => {
  if (e.target === $("spent-sheet") && e.clientY < e.target.getBoundingClientRect().top) e.target.close();
});
/** 直した内容を、その日記に残す（文は変えない）。金額と順番で見分けるので、文のほかの所を書き直しても残る */
async function setSpent(change, message) {
  const { id, at, name } = asked;
  $("spent-sheet").close();
  const put = async (next) => {
    const { spent: was, ...rest } = entries.find((e) => e.id === id) ?? {};
    if (!rest.id) { toast("この日記は、もうありません。"); return null; }
    const list = next(was ?? []), after = { ...rest, ...(list.length && { spent: list }), updatedAt: stamp(rest) };
    if (!(await attempt(() => db.put("entries", after)))) return null;
    entries = merge(entries, [after]);
    refresh();
    return was ?? [];
  };
  const others = (list) => list.filter((s) => s.at !== at);
  const before = await put((was) => [...others(was), { ...was.find((s) => s.at === at), at, name, ...change }]);
  if (before) toast(message, "元に戻す", () => put((now) => [...others(now), ...before.filter((s) => s.at === at)]));
}
const cleanSpent = (list) => (Array.isArray(list) ? list.filter((s) => s && /^\d+:\d+$/.test(s.at) && typeof s.name === "string")
  .map(({ at, name, genre, out }) => ({ at, name, ...(GENRES.includes(genre) && { genre }), ...(typeof out === "boolean" && { out }) })) : []);

/* ---------- 💩の回数 ---------- */

const POOP_SPANS = { day: "日", week: "週", month: "月", year: "年" };
let poopSpan = "day";
/** その日記を1回と数えるか。自分で決めた分（e.poop）を先に見る。💩がなければ undefined */
const isPoop = (e) => { const said = readPoop(e.text); return said === undefined ? said : e.poop ?? said; };
function poopDays(span, day) {
  const d = fromKey(day), y = d.getFullYear(), m = d.getMonth();
  if (span === "week") return [weekStart(day), addDays(weekStart(day), 6)];
  if (span === "month") return [toKey(new Date(y, m, 1)), toKey(new Date(y, m + 1, 0))];
  return span === "year" ? [`${y}-01-01`, `${y}-12-31`] : [day, day];
}
function poopPart(list) {
  const all = entries.filter((e) => e.text.includes(POOP)); // 💩を一度も使っていなければ、出さない
  if (!all.length) return [];
  const box = el("section", "poop");
  drawPoop(box, list, all.filter(isPoop));
  return [box];
}
let renderPoop = () => {};
function drawPoop(box, list, all) {
  renderPoop = () => { drawPoop(box, list, all); showPoop(); };
  const within = (span) => { const [from, to] = poopDays(span, copyDay); return all.filter((e) => e.date >= from && e.date <= to); };
  const tabs = el("div", "spans");
  for (const [span, name] of Object.entries(POOP_SPANS)) {
    const n = within(span).length;
    const b = button("", `${name} ${n}回`, () => {
      poopSpan = span;
      renderPoop();
      box.querySelector("[aria-pressed=true]").focus({ preventScroll: true });
    });
    const sum = el("b", "", n);
    sum.append(el("i", "", "回"));
    b.append(el("span", "", name), sum);
    b.setAttribute("aria-pressed", String(span === poopSpan));
    tabs.append(b);
  }
  const of = within(poopSpan), [from, to] = poopDays(poopSpan, copyDay);
  const shape = { day: () => poopRows(list), week: () => poopWeek(of, from), month: () => poopMonth(of, from, to), year: () => poopYear(of) }[poopSpan]();
  box.replaceChildren(el("h3", "", `${POOP}の回数`), tabs, ...shape,
    el("p", "", `${POOP}の入った日記を、1件で1回と数えます。「出なかった」などは数えません。${POOP}は、数えるときだけ使ってください`));
}
/** 回数の所を、できるだけ全部見せる */
const showPoop = () => showPart(".poop");
function showPart(name) {
  const text = $("copying-text"), box = text.querySelector(name);
  if (box) text.scrollTop = box.offsetTop - text.offsetTop; // 画面より短ければ、いちばん下で止まる
}
/** 量で大きさを変えた💩 */
function poopMark(amount) {
  const m = el("span", `mark-${amount ?? "none"}`, POOP);
  m.setAttribute("aria-hidden", "true");
  return m;
}
/** 期間ぜんぶの量の内訳 */
function poopAmounts(of) {
  const by = [3, 2, 1, undefined].map((a) => [a, of.filter((e) => readAmount(e.text) === a).length]).filter(([, n]) => n);
  if (!by.some(([a]) => a)) return [];
  const bar = el("div", "amount-bar"), names = el("div", "amount-names");
  for (const [a, n] of by) {
    const part = el("i", `amount-${a ?? "none"}`), name = el("span", "", a ? AMOUNTS[a] : "量なし");
    part.style.flexGrow = n;
    name.prepend(el("i", `amount-${a ?? "none"}`));
    name.append(el("b", "", n));
    bar.append(part);
    names.append(name);
  }
  return [el("h4", "", "量"), bar, names];
}
/** その日の分。数え方が違っていたら、その場で直せる */
function poopRows(list) {
  const mine = list.filter((e) => e.text.includes(POOP)), left = mine.filter((e) => !isPoop(e)), counted = mine.filter(isPoop);
  const row = (e) => {
    const r = el("div", "one"), on = isPoop(e);
    r.append(el("small", "", timeOf(e)), el("span", "", brief(e.text).trim().replace(/\s*\n\s*/g, "\u3000")));
    const b = button("", `${timeOf(e)} を${on ? "数えない" : "数える"}`, () => setPoop(e.id, !on));
    b.textContent = on ? "数えない" : "数える";
    r.append(b);
    return r;
  };
  return [...counted.map(row), ...(left.length ? [el("h4", "", "数えていないもの"), ...left.map(row)] : [])];
}
const clockAt = (e) => { const [h, m] = timeOf(e).split(":").map(Number); return (h * 60 + m) / 14.4; }; // 0時から24時までの、何%の所か
/** 日を押したら、その日を開く */
function poopDay(day, n) {
  const b = button("", `${dayText(day)} ${n}回`, () => {
    poopSpan = "day";
    moveCopying(day);
    showPoop();
  });
  b.disabled = !n;
  b.classList.toggle("on", day === copyDay);
  return b;
}
function poopWeek(of, from) {
  const grid = el("div", "week-clock"), hours = el("div", "hours");
  for (const h of [0, 6, 12, 18, 24]) { const s = el("span", "", `${h}時`); s.style.top = `${h / 0.24}%`; hours.append(s); }
  grid.append(hours);
  for (let i = 0; i < 7; i++) {
    const day = addDays(from, i), mine = of.filter((e) => e.date === day), b = poopDay(day, mine.length), clock = el("span", "clock");
    for (const e of mine) { const s = poopMark(readAmount(e.text)); s.style.top = `${clockAt(e)}%`; clock.append(s); }
    b.append(el("span", "name", WEEKDAYS[i]), el("span", "date", fromKey(day).getDate()), clock, el("b", "", day > todayKey() ? "" : mine.length));
    grid.append(b);
  }
  return [el("h5", "", `${dayText(from)}〜${dayText(addDays(from, 6))}`), grid, ...poopAmounts(of)];
}
let poopListed = false; // 月を、一覧で見ているか
function poopMonth(of, from, to) {
  const shape = el("div", "shapes");
  for (const [listed, name] of [[false, "カレンダー"], [true, "一覧"]]) {
    const b = button("", name, () => { poopListed = listed; renderPoop(); });
    b.textContent = name;
    b.setAttribute("aria-pressed", String(listed === poopListed));
    shape.append(b);
  }
  const byDay = Map.groupBy(of.toSorted(inOrder), (e) => e.date), days = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push([day, (byDay.get(day) ?? []).map((e) => readAmount(e.text))]);
  const head = el("div", "month-head");
  head.append(el("h5", "", `${fromKey(from).getFullYear()}年${fromKey(from).getMonth() + 1}月`), shape);
  const none = new Set(entries.filter((e) => e.text.includes(POOP) && !isPoop(e)).map((e) => e.date)); // 「出なかった」と書いた日
  return [head, poopListed ? poopDayList(days, none) : poopCalendar(days, none), ...poopAmounts(of), ...poopHours(of)];
}
/** 回数は💩の数、量は💩の大きさで見せる */
function poopCalendar(days, none) {
  const grid = el("div", "month-count");
  grid.append(...WEEKDAYS.map((w) => el("span", "", w)), ...Array.from({ length: fromKey(days[0][0]).getDay() }, () => el("span")));
  for (const [day, amounts] of days) {
    const b = poopDay(day, amounts.length), marks = el("span", "marks");
    if (amounts.length) b.setAttribute("aria-label", `${dayText(day)} ${sayDay(amounts)}`);
    if (!amounts.length && none.has(day)) marks.append("0");
    marks.append(...amounts.slice(0, 4).map(poopMark), ...(amounts.length > 4 ? [el("small", "", `+${amounts.length - 4}`)] : []));
    b.append(el("span", "", fromKey(day).getDate()), marks);
    grid.append(b);
  }
  return grid;
}
function poopDayList(days, none) {
  const list = el("div", "day-list");
  for (const [day, amounts] of days.filter(([d]) => d <= todayKey()).reverse()) {
    const b = poopDay(day, amounts.length), marks = el("span", "marks"), said = amounts.length ? sayDay(amounts) : none.has(day) ? "出なかった" : "記録なし";
    marks.append(...amounts.map(poopMark));
    b.setAttribute("aria-label", `${dayText(day)} ${said}`);
    b.append(el("span", "day-name", `${fromKey(day).getDate()}日(${WEEKDAYS[fromKey(day).getDay()]})`), marks, el("span", "said", said));
    list.append(b);
  }
  return list;
}
function poopYear(of) {
  const months = Array.from({ length: 12 }, (_, i) => of.filter((e) => Number(e.date.slice(5, 7)) === i + 1)), top = Math.max(1, ...months.map((m) => m.length));
  const bars = el("div", "bars");
  months.forEach((mine, i) => {
    const one = el("div"), bar = el("div", "stack");
    bar.style.height = `${(mine.length / top) * 130}px`;
    for (const a of [undefined, 1, 2, 3]) {
      const part = el("i", `amount-${a ?? "none"}`);
      part.style.flexGrow = mine.filter((e) => readAmount(e.text) === a).length;
      bar.append(part);
    }
    one.append(el("b", "", mine.length), bar, el("span", "", `${i + 1}`));
    bars.append(one);
  });
  return [el("h5", "", `${copyDay.slice(0, 4)}年`), bars, ...poopAmounts(of), ...poopHours(of)];
}
/** 何時台に多いか */
function poopHours(of) {
  if (!of.length) return [];
  const by = Array(24).fill(0);
  of.forEach((e) => { by[Number(timeOf(e).slice(0, 2))]++; });
  const most = Math.max(...by), head = el("h4", "", "何時に多いか"), bars = el("div", "by-hour"), foot = el("div", "hour-foot");
  head.append(el("span", "", `${by.indexOf(most)}時台がいちばん多い`));
  bars.append(...by.map((n) => { const i = el("i", n === most ? "most" : ""); i.style.height = `${(n / most) * 100}%`; return i; }));
  for (const h of [0, 6, 12, 18, 24]) { const s = el("span", "", `${h}時`); s.style.left = `${h / 0.24}%`; foot.append(s); }
  return [head, bars, foot];
}
/** 数えるかどうかを、その日記に残す（文は変えない）。文から決めたとおりに戻したら、印は外す */
async function setPoop(id, on) {
  const put = async (value) => {
    const { poop: was, ...rest } = entries.find((e) => e.id === id) ?? {};
    if (!rest.id) return toast("この日記は、もうありません。");
    const after = { ...rest, ...(value !== readPoop(rest.text) && { poop: value }), updatedAt: stamp(rest) };
    if (!(await attempt(() => db.put("entries", after)))) return false;
    entries = merge(entries, [after]);
    refresh();
    return true;
  };
  if (await put(on)) toast(on ? "数えるようにしました" : "数えないようにしました", "元に戻す", () => put(!on));
}

function openCopying(day) {
  if (copyDay !== day) copyTop = 0;
  poopSpan = spentSpan = "day";
  copyDay = day;
  renderCopying();
  $("copying").showModal();
  if (copyTop) $("copying-text").scrollTop = copyTop; else toCopied();
  stayAwake();
}
$("copying-text").addEventListener("scroll", () => { if ($("copying").open) copyTop = $("copying-text").scrollTop; }, { passive: true });

/* いちばん下の出費と回数へ、見出しから1回で移る。もう一度押すと、読んでいた所へ戻る */
let readTop = 0;
for (const [id, part] of [["to-money", ".money"], ["to-poop", ".poop"]]) $(id).addEventListener("click", () => {
  const text = $("copying-text"), at = text.scrollTop;
  showPart(part);
  if (Math.abs(text.scrollTop - at) < 2) text.scrollTop = readTop; else readTop = text.scrollTop > at && at < text.querySelector(".money, .poop").offsetTop - text.offsetTop - 40 ? at : readTop;
});

/* 書き写している間は、画面が暗くならないようにする。ほかのアプリへ移ると外れるので、戻ったときに頼み直す */
let awake = null;
async function stayAwake() {
  if (!$("copying").open || document.hidden || (awake && !awake.released)) return;
  try {
    awake = await navigator.wakeLock?.request("screen");
    if (!$("copying").open) awake?.release(); // 頼んでいる間に閉じたとき
  } catch { /* 電池が少ないときなどは断られる。暗くなるだけなので、そのまま使える */ }
}
$("copying").addEventListener("close", () => { awake?.release().catch(() => {}); awake = null; });
document.addEventListener("visibilitychange", stayAwake);

/* ---------- 1か月を一覧で ---------- */

for (const b of $("month-shape").children) b.addEventListener("click", () => {
  monthList = b.dataset.is === "list";
  keepSetting("nikki-month-shape", b.dataset.is);
  render();
  toLatest();
});

function renderMonthList() {
  const month = selected.slice(0, 7);
  const byDay = Map.groupBy(entries.filter((e) => e.date.startsWith(month)).sort(inOrder), (e) => e.date);
  for (const t of topics) if (t.text && t.id.startsWith(month) && !byDay.has(t.id)) byDay.set(t.id, []); // トピックだけの日も並べる
  const days = [...byDay].sort(([a], [b]) => b.localeCompare(a));
  const shown = [];
  let box = null, boxed = null; // いま日を入れているまとめの箱と、そのまとめ
  for (const [d, list] of days) {
    const b = button("day-row", "", () => goToDay(d));
    const trip = tripsOn(d)[0], kind = dayKind(d);
    if (kind) b.classList.add(`k-${kind}`);
    const when = el("span", "when");
    when.append(el("b", "", fromKey(d).getDate()), el("small", "", WEEKDAYS[fromKey(d).getDay()]));
    if (list.some((e) => e.star)) when.append(el("i", "star-mark", "★"));
    const about = el("span", "about");
    const topic = topicOf(d), gist = textsOf(list).join(" ／ ") || (photoCount(list) ? `写真${photoCount(list)}枚` : "");
    if (topic) about.append(topicLine(topic));
    b.classList.toggle("has-topic", !!topic);
    about.append(...(gist ? [el("span", "gist", gist)] : []),
      el("small", "", amount(list)));
    const off = holidayOf(d);
    if (off) about.lastChild.prepend(el("span", "off-name", off), "・");
    if (trip) about.lastChild.prepend(el("b", "nth-day", `${dayNumber(trip.start, d)}日目`), "・");
    b.append(when, about);
    const face = faceOf(d);
    if (face) b.append(thumbImage(face));
    if (trip && trip !== boxed) shown.push(box = tripBox(trip));
    boxed = trip;
    if (trip) box.append(b); else shown.push(b);
  }
  $("timeline").replaceChildren(...(shown.length ? shown : [el("p", "empty", "この月の日記はありません。")]));
}

/** まとめの日を囲む箱。上の名前を押すと、まとめを開く */
function tripBox(trip) {
  const box = el("section", "trip-box");
  const head = button("trip-box-head", "", () => openTrip(trip.id));
  const short = (key) => `${fromKey(key).getMonth() + 1}/${fromKey(key).getDate()}`;
  const days = dayNumber(trip.start, trip.end);
  head.append($("open-trips").querySelector("svg").cloneNode(true), el("b", "", trip.title),
    el("small", "", days > 1 ? `${short(trip.start)}〜${short(trip.end)}・${days}日間` : short(trip.start)));
  box.append(head);
  return box;
}

/* ---------- お気に入り ---------- */

/** まだ送っていない日記に付ける星。押すたびに入れ替わり、いまどちらかを change へ渡す */
function starButton(name, on, change) {
  const b = button("star icon", "", () => { on = !on; b.setAttribute("aria-pressed", on); change(on); });
  b.append($("draft-star").firstElementChild.cloneNode(true));
  b.setAttribute("aria-label", name);
  b.setAttribute("aria-pressed", on);
  keepKeyboard(b);
  return b;
}
function showStar(b, entry) {
  b.setAttribute("aria-pressed", !!entry.star);
  b.onclick = () => star(entry.id, b);
}
async function star(id, b) {
  const before = entries.find((e) => e.id === id);
  if (!before) return toast("この日記は、もうありません。");
  const { star: was, ...rest } = before;
  const next = { ...rest, ...(!was && { star: true }), updatedAt: stamp(before) };
  if (!(await attempt(() => db.put("entries", next)))) return;
  entries = merge(entries, [next]);
  b.setAttribute("aria-pressed", !was);
  refresh();
  toast(was ? "お気に入りから外しました" : "お気に入りに入れました");
}
function renderStars() {
  const words = unitWords();
  const list = entries.filter((e) => e.star && (!words.length || matches(e.text, words))).sort((a, b) => inOrder(b, a));
  $("tab-stars").querySelector("span").textContent = words.length ? `${list.length}件` : "";
  $("tab-stars").setAttribute("aria-label", `お気に入り${words.length ? ` ${list.length}件` : ""}`);
  if ($("stars-panel").hidden) return;
  $("stars-panel").replaceChildren(...(list.length ? [...Map.groupBy(list, (e) => e.date)].flatMap(([day, inside]) => {
    const head = button("trip-day", "", () => goToDay(day));
    head.append(el("b", "", formatDate(day)), el("small", "", tripsOn(day)[0]?.title ?? ""));
    return [head, ...inside.map(entryRow)];
  }) : [el("p", "", words.length ? "当てはまるお気に入りはありません。" : "書くときに☆を押すか、書いた日記を押して「お気に入り」を押すと、ここに集まります。")]));
  wearLayout($("stars-panel"), layoutNow());
}

/* ---------- 共有した動画やページ ---------- */

const LINK_STEP = 40;
let linkSite = "", linkLimit = LINK_STEP; // 絞っているサイトの名前。"" ならすべて
/** 日記に入れたURLを、新しい順に並べる。絵と題名を押すとそのページ、下の行を押すと日記が開く */
function renderLinks() {
  const words = unitWords();
  const all = entries.flatMap((e) => urlsIn(e.text).map((u) => ({ e, u, site: u.known ? u.name : "その他" })));
  const found = all.filter(({ e, u }) => !words.length || matches(`${u.name}\n${e.text}`, words)).sort((a, b) => inOrder(b.e, a.e));
  $("tab-links").hidden = !all.length && $("links-panel").hidden; // 1つも無いときは、場所を取らない
  $("tab-links").textContent = words.length ? `リンク ${found.length}件` : "リンク";
  if ($("links-panel").hidden) return;
  const sites = [...Map.groupBy(found, (x) => x.site)].sort(([a, x], [b, y]) => (a === "その他") - (b === "その他") || y.length - x.length);
  if (!sites.some(([site]) => site === linkSite)) linkSite = "";
  const list = found.filter((x) => !linkSite || x.site === linkSite);
  const chips = el("div", "chips");
  if (sites.length > 1) chips.append(...[["", found], ...sites].map(([site, inside]) => {
    const b = button("", "", () => { linkSite = site; linkLimit = LINK_STEP; renderLinks(); });
    b.append(site || "すべて", el("small", "", inside.length));
    b.setAttribute("aria-pressed", site === linkSite);
    return b;
  }));
  const left = $("links-panel").querySelector(".chips")?.scrollLeft ?? 0;
  const nodes = [...Map.groupBy(list.slice(0, linkLimit), ({ e }) => e.date.slice(0, 7))].flatMap(([month, inside]) =>
    [el("h3", "year", `${month.slice(0, 4)}年${Number(month.slice(5))}月`), ...inside.map(linkRow)]);
  if (list.length > linkLimit) {
    const more = button("text wide", "", () => { linkLimit += LINK_STEP; renderLinks(); });
    more.textContent = `もっと前のリンク（あと${list.length - linkLimit}件）`;
    nodes.push(more);
  }
  $("links-panel").replaceChildren(...(sites.length > 1 ? [chips] : []), ...(nodes.length ? nodes : [el("p", "none", words.length ? "当てはまるリンクはありません。" : "動画やページを共有した日記が、ここに集まります。")]));
  chips.scrollLeft = left;
}
function linkRow({ e, u }) {
  const { title, note } = aboutLink(e.text, u);
  const row = el("div", "shared");
  const go = Object.assign(el("a", "go"), { href: u.url, target: "_blank", rel: "noopener noreferrer", draggable: false });
  const pic = el("span", u.play ? "pic play" : "pic"), say = el("span", "say");
  const plain = () => { if (e.photos.length) pic.append(thumbImage(e.photos[0])); else pic.append(el("i", "", u.name)); }; // 絵の無いサイトは、日記に付けた写真か、サイトの名前
  if (u.movie) movieImage(u.movie).then((src) => { pic.style.backgroundImage = `url(${src})`; }, plain);
  else plain();
  say.append(el("b", "", title), el("small", "", u.name));
  go.append(pic, say);
  const from = button("from", `${formatDate(e.date)}の日記を開く`, () => goToEntry(e));
  from.append(el("small", "", dayText(e.date)), el("span", "", note || "日記を見る"));
  row.append(go, from);
  return row;
}

/* ---------- この日の写真（カレンダーなどに出す1枚） ---------- */

$("photo-face").addEventListener("click", async () => {
  $("photo-menu").close();
  const day = entries.find((e) => e.id === held.entry)?.date;
  const changed = entries.filter((e) => e.date === day && e.photos.some((p) => p.face || p.id === held.photo)).map((e) => ({
    ...e, updatedAt: stamp(e), photos: e.photos.map(({ face, ...p }) => (p.id === held.photo ? { ...p, face: true } : p)),
  }));
  if (!changed.length || !(await attempt(() => db.putAll({ entries: changed })))) return;
  entries = merge(entries, changed);
  refresh();
  toast(`${dayText(day)}の写真にしました`, "カレンダーで見る", () => { monthList = false; keepSetting("nikki-month-shape", "grid"); showMonth(day); });
});
/** 開いている画面を閉じて、その日のある月を出す */
function showMonth(day) {
  keepWay();
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  showWay();
  selected = day;
  setMonthView(true);
}

/* ---------- 1年をふりかえる ---------- */

let yearOpen = "";
function yearLink(year) {
  const b = button("year-link", "", () => openYear(year));
  b.textContent = "1年をふりかえる";
  return b;
}
function openYear(year) {
  yearOpen = String(year);
  renderYearPage();
  if (!$("year").open) $("year").showModal();
  $("year").scrollTop = 0;
}
for (const [id, n] of [["prev", -1], ["next", 1]]) $(`year-${id}`).addEventListener("click", () => openYear(Number(yearOpen) + n));

/** 月を代表する写真。お気に入り、自分で選んだ写真、写真のいちばん多い日記の順 */
function monthFace(list) {
  const shots = list.filter((e) => e.photos.length);
  const best = shots.find((e) => e.star) ?? shots.find((e) => e.photos.some((p) => p.face)) ?? shots.toSorted((a, b) => b.photos.length - a.photos.length)[0];
  return best && (best.photos.find((p) => p.face) ?? best.photos[0]);
}
function renderYearPage() {
  const y = yearOpen, today = todayKey();
  const list = entries.filter((e) => e.date.startsWith(y) && e.date <= today).sort(inOrder);
  const tripsIn = trips.filter((t) => t.start.startsWith(y) && t.start <= today).sort((a, b) => a.start.localeCompare(b.start));
  const visits = spots.map((s) => ({ s, visits: visitsOf(s) }))
    .map(({ s, visits }) => ({ s, now: visits.filter((v) => v.days.some((d) => d.startsWith(y))).length, first: visits.flatMap((v) => v.days).sort()[0] })).filter((x) => x.now);
  $("year-title").textContent = `${y}年`;
  $("year-prev").disabled = !entries.some((e) => e.date < y);
  $("year-next").disabled = y >= today.slice(0, 4);
  const months = el("div", "months");
  months.append(...Array.from({ length: 12 }, (_, i) => {
    const key = `${y}-${String(i + 1).padStart(2, "0")}`;
    const inside = list.filter((e) => e.date.startsWith(key));
    const b = button("", `${i + 1}月 ${amount(inside)}`, () => showMonth(inside.at(-1).date));
    const face = monthFace(inside);
    if (face) b.append(thumbImage(face));
    b.append(el("b", "", `${i + 1}月`));
    b.disabled = !inside.length;
    return b;
  }));
  const facts = el("dl", "facts");
  facts.append(...[["日記", list.length, "件"], ["写真", photoCount(list), "枚"], ["まとめ", tripsIn.length, "件"], ["行った所", visits.length, "か所"]].map(([name, n, unit]) => {
    const box = el("div"), dd = el("dd", "", n.toLocaleString());
    dd.append(el("small", "", unit));
    box.append(el("dt", "", name), dd);
    return box;
  }));
  const nodes = [months, facts];
  const chips = (title, items) => {
    if (!items.length) return;
    const row = el("div", "chips wrap");
    row.append(...items);
    nodes.push(el("h3", "year", title), row);
  };
  const place = ({ s, now }, count) => { const b = button("place", "", () => openSpot(s.id)); b.append(s.name); if (count) b.append(el("small", "", `${now}回`)); return b; };
  chips("よく行った所", visits.toSorted((a, b) => b.now - a.now).filter((x) => x.now > 1).slice(0, 5).map((x) => place(x, true)));
  chips("はじめて行った所", visits.filter((x) => x.first.startsWith(y)).sort((a, b) => a.first.localeCompare(b.first)).slice(-8).map((x) => place(x)));
  chips("この年のまとめ", tripsIn.map((t) => { const b = button("trip", "", () => openTrip(t.id)); b.append(tripName(t, tripsIn)); return b; }));
  const stars = [...Map.groupBy(list.filter((e) => e.star), (e) => e.date)];
  if (stars.length) {
    const box = el("div", "days year-stars");
    wearLayout(box, layoutNow());
    box.append(...stars.flatMap(([day, inside]) => { const h = button("trip-day", "", () => goToDay(day)); h.append(el("b", "", dayText(day))); return [h, ...inside.map(entryRow)]; }));
    nodes.push(el("h3", "year", "お気に入り"), box);
  }
  $("year-body").replaceChildren(...nodes);
}

/* ---------- 思い出をひとつ ---------- */

let memory = {}; // 出している思い出 { id, day }。その日のうちは同じものを出し、「ほかの思い出」を押したときだけ替える
function memoryCard() {
  const today = todayKey();
  const old = entries.filter((e) => e.photos.length && e.text && e.date < addDays(today, -30));
  if (old.length < 5) return [];
  const e = (memory.day === today && old.find((x) => x.id === memory.id)) || old[Math.floor(fromKey(today) / 86400000) % old.length];
  memory = { id: e.id, day: today };
  const d = fromKey(e.date);
  const box = el("section", "memory");
  const next = button("memory-next", "", () => {
    const rest = old.filter((x) => x !== e);
    memory.id = rest[Math.floor(Math.random() * rest.length)].id;
    box.replaceWith(...memoryCard());
  });
  next.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 7h3.5c5 0 4 10 9.5 10h3M4 17h3.5c1.8 0 2.8-1.3 3.6-3M13.5 9.5c.8-1.5 1.8-2.5 3.5-2.5h3M17.5 4l3 3-3 3M17.5 14l3 3-3 3"/></svg>';
  next.append("ほかの思い出");
  const open = button("memory-open", `${formatDate(e.date)}の写真`, () => openViewer(e, 0, undefined, true));
  const pic = el("span", "pic"), when = el("span", "when");
  pic.append(thumbImage(e.photos[0]));
  when.append(el("small", "", `${d.getFullYear()}年`), el("b", "", `${d.getMonth() + 1}/${d.getDate()}`), el("small", "", `${WEEKDAYS[d.getDay()]}曜日`));
  open.append(pic, when, el("p", "", brief(e.text)));
  box.append(el("h3", "", "思い出をひとつ"), next, open);
  return [box];
}

/* ---------- 撮った時刻に分けて入れる ---------- */

// 分けている途中 { groups: [{ date, time, files: まだ読んでいない写真, photos: 読んだ写真, tiles, input, unknown }], total, unreadable, done }
let sorting = null;

/**
 * 写真を付ける。撮った時刻がどれも近ければ、その時刻で記録する。何も書いていない欄に、別々のときに撮った写真を入れたら、時刻ごとに分ける画面を出す。
 * もう写真が付いている欄に足すとき、日記を直すときは、時刻を変えずにそのまま付ける
 */
async function sortOrAdd(tray, files) {
  if (tray !== draftPhotos || tray.list.length) return addPhotosTo(tray, files);
  turnPage();
  const blank = draftEmpty(), place = draftPlace();
  const { groups, unknown } = await groupByTaken(files, { date: todayKey(), time: nowTime() });
  if (groups.length < 2 || !blank) {
    await addPhotosTo(tray, files);
    if (groups.length === 1 && !unknown.length && tray.list.length) useTaken(groups[0]);
    return;
  }
  if (unknown.length) groups.push({ ...place, files: unknown, unknown: true });
  sorting = { groups: groups.map((g) => ({ ...g, photos: [], star: draftStar })), total: files.length, unreadable: 0 };
  openSorter();
}
const BACK_TO_NOW = "いまの時刻にする";
/** 時刻を直したり送ったりして用が済んだ「撮影時刻で記録します」の知らせを、出したままにしない */
function dropTakenToast() { if (toastShown && $("toast").querySelector("button").textContent === BACK_TO_NOW) hideToast(); }
/** 例：「撮影時刻（11:22）で記録します」。ほかの日のときは、日付を2行目に出す */
const takenText = ({ date, time }, end) => date === selected ? `撮影時刻（${time}）で${end}` : `撮影時刻で${end}\n${formatDate(date)} ${time}`;
/** 下書きを、写真を撮った日と時刻にする。自分で時刻を選んだり書いたりしてあれば、そちらを使う */
function useTaken({ date, time }) {
  const place = draftPlace();
  if (when?.picked || leadingTime($("draft").value) || Math.abs(minutesOf({ date, time }) - minutesOf(place)) <= NEAR) return;
  const use = () => {
    when = { ...(when ?? clockNow()), taken: { date, time } };
    renderWhen();
    keepDraft();
    toast(takenText({ date, time }, "記録します"), BACK_TO_NOW, () => $("when-now").click());
  };
  // 前の日を開いて書いているときは、その日に書きたいはず。撮った日が違えば、勝手には移さない
  if (selected === todayKey() || selected === date) return use();
  toast(`${dayText(date)} ${time}に撮った写真です`, "その日に入れる", () => { if (!draftEmpty()) use(); });
}

function openSorter() {
  let day;
  $("sorter-list").replaceChildren(...sorting.groups.flatMap((g) => {
    const head = [];
    if (g.unknown || g.date !== day) {
      const trip = !g.unknown && tripsOn(g.date)[0];
      const h = el("h3", "year", g.unknown ? "撮った時刻が分からない写真" : dayText(g.date));
      if (trip) h.append(el("small", "", `${trip.title} ${dayNumber(trip.start, g.date)}日目`));
      head.push(h);
    }
    day = g.date;
    const box = el("div", "shot"), pics = el("div", "pics");
    g.tiles ??= g.files.map(() => el("i"));
    pics.append(...g.tiles);
    if (!g.input) {
      g.input = Object.assign(el("textarea"), { rows: 1, placeholder: "ひとこと" });
      g.input.setAttribute("aria-label", `${g.time}の写真へのひとこと`);
      for (const type of ["input", "focus"]) g.input.addEventListener(type, fitShot);
    }
    const star = starButton(`${g.time}の写真をお気に入りにする`, g.star, (on) => { g.star = on; });
    box.append(el("b", "", g.time), pics, star, g.input);
    return [...head, box];
  }));
  $("sorter").showModal();
  $("sorter").scrollTop = 0;
  readShots();
}
/** ひとことの欄は文に合わせて伸ばし、書いている所をキーボードの上に見せる */
function fitShot() {
  const t = document.activeElement;
  if (!t?.matches(".shot textarea")) return;
  const box = $("sorter"), at = box.scrollTop;
  t.style.height = "auto";
  t.style.height = `${t.scrollHeight}px`;
  box.scrollTop = at;
  // 画面より長くなったら、末尾を書いているときだけ、いちばん下に合わせる
  const long = t.offsetHeight > box.clientHeight - 100;
  if (!long || t.selectionEnd === t.value.length) t.scrollIntoView({ block: long ? "end" : "nearest" });
}
const shotsLeft = () => sorting.groups.reduce((n, g) => n + g.files.length, 0);
function sayShots() {
  const n = sorting.groups.length, left = shotsLeft();
  $("sorter-lead").textContent = `写真${sorting.total}枚を、撮った時刻で${n}件に分けました。ひとことは、空のままでもかまいません。`;
  $("sorter-all").textContent = left ? `写真を読み込んでいます ${sorting.total - left}/${sorting.total}` : `${n}件に分けて入れる`;
  $("sorter-all").disabled = $("sorter-one").disabled = left > 0;
}
/** 写真を1枚ずつ小さくして端末に入れる。その間も、ひとことは書ける。閉じたら止まり、開き直すと続きから */
async function readShots() {
  sayShots();
  const job = sorting;
  if (job.reading) return;
  job.reading = true;
  addingPhotos++;
  for (const g of job.groups) {
    while (g.files.length && $("sorter").open) {
      const tile = g.tiles[g.photos.length];
      try {
        const photo = await addPhoto(g.files[0]);
        g.photos.push(photo);
        const img = thumbImage(photo);
        tile.replaceWith(img);
        g.tiles[g.tiles.indexOf(tile)] = img;
        g.files.shift();
      } catch (err) {
        // 読めない写真は飛ばす。空き容量が足りないときは、そこまでにする
        const lost = err.name === "UnreadablePhoto" ? [g] : job.groups;
        if (lost === job.groups) saveFailed(err); else job.unreadable++;
        for (const x of lost) for (const t of x.tiles.splice(x.photos.length, lost === job.groups ? Infinity : 1)) t.remove();
        if (lost === job.groups) job.groups.forEach((x) => { x.files = []; }); else g.files.shift();
      }
      if (sorting === job) sayShots();
    }
  }
  addingPhotos--;
  job.reading = false;
  fitDraft();
  tidyDraft();
  if (sorting !== job || shotsLeft()) return;
  if (job.groups.some((g) => !g.photos.length)) {
    job.groups = job.groups.filter((g) => g.photos.length);
    job.total = job.groups.reduce((n, g) => n + g.photos.length, 0);
    if (!job.groups.length) { job.done = true; $("sorter").close(); } else { $("sorter").close(); openSorter(); }
  }
  if (job.unreadable) toast(`${job.unreadable}枚は、この端末では読み込めない形式でした。`);
}
$("sorter").addEventListener("close", () => {
  tidyDraft();
  if (sorting.done || $("sorter").open) return;
  const job = sorting;
  toast("写真は入れていません", "分ける画面に戻る", () => { sorting = job; openSorter(); });
});
$("sorter-one").addEventListener("click", () => {
  sorting.done = true;
  $("sorter").close();
  setDraftStar(sorting.groups.some((g) => g.star));
  $("draft").value = sorting.groups.map((g) => g.input.value.trim()).filter(Boolean).join("\n");
  draftPhotos.set(sorting.groups.flatMap((g) => g.photos));
  draftGuard.start($("draft").value, { forget: false });
  when ??= clockNow();
  renderWhen();
  keepDraft();
});
$("sorter-all").addEventListener("click", async () => {
  $("sorter-all").disabled = true;
  const at = Date.now(), names = new Set();
  const made = sorting.groups.map((g) => {
    const tagged = takeTags(g.input.value.trim());
    tagged.names.forEach((n) => names.add(n));
    return { id: newId(), date: g.date, ...chosenTime(g.time, tagged.text), text: tagged.text, photos: framed(tagged.text, g.photos), ...(g.star && { star: true }), createdAt: at, updatedAt: at };
  });
  const added = [...names].map(newSpot);
  const ok = await attempt(() => db.putAll({ entries: made, spots: added }));
  $("sorter-all").disabled = false;
  if (!ok) return;
  entries = merge(entries, made);
  addSpots(added);
  sorting.done = true;
  $("sorter").close();
  if (draftEmpty()) stopWriting();
  goToDay(made[0].date);
  toast(`${made.length}件に分けて、撮影時刻で記録しました`, "元に戻す", async () => {
    const back = made.filter((m) => entries.find((e) => e.id === m.id)?.updatedAt === m.updatedAt); // そのあと書き足したものは残す
    if (!(await attempt(() => db.putAll({ entries: [] }, back)))) return;
    entries = entries.filter((e) => !back.some((m) => m.id === e.id));
    refresh();
  });
  navigator.storage?.persist?.().catch(() => {});
});

/* ---------- 検索 ---------- */

const RESULT_STEP = 200; // 一度に並べる件数。いちばん下に近づいたら、続きを足す
let resultLimit = RESULT_STEP;
let resultWatch = null;

/** 当たった所が見えるように、その少し手前から切り出して印を付ける */
function marked(text, words) {
  const p = el("p");
  const ranges = hitRanges(text, words);
  const cut = ranges.length && ranges[0][0] > 30 ? [...text.slice(0, ranges[0][0])].slice(0, -16).join("").length : 0;
  let at = cut;
  if (cut) p.append("…");
  for (const [from, to] of ranges) {
    p.append(text.slice(at, from), el("mark", "", text.slice(from, to)));
    at = to;
  }
  p.append(text.slice(at));
  return p;
}

const RECENT_KEY = "nikki-recent-words";
const recentWords = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) ?? []; } catch { return []; } };
function keepWord() {
  const word = $("query").value.trim();
  if (word) keepSetting(RECENT_KEY, JSON.stringify([word, ...recentWords().filter((w) => w !== word)].slice(0, 8)));
}
let searchYear = "", photosOnly = false;

/** 何も打っていないとき。前に探したことばと、よく行く所から始められるようにする */
/** 最近のまとめに出てくる県を、多い順に */
function recentPrefs() {
  const count = new Map();
  for (const t of [...trips].sort((a, b) => b.start.localeCompare(a.start)).slice(0, 12)) {
    for (const pref of new Set([t.title, ...entriesIn(t).map((e) => ownWords(e.text))].flatMap(areasIn).map((x) => x.pref))) count.set(pref, (count.get(pref) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1]).map(([pref]) => pref);
}
function renderSearchStart() {
  const use = (word) => { $("query").value = word; searchYear = ""; photosOnly = false; searchAgain(); };
  const group = (title, words, kind) => {
    if (!words.length) return [];
    const row = el("div", "chips wrap");
    row.append(...words.map((w) => { const b = button(kind, "", () => use(w)); b.textContent = w; return b; }));
    return [el("h3", "year", title), row];
  };
  const today = todayKey();
  const often = spots.map((s) => [s.name, visitsOf(s).length]).filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name]) => name);
  const names = [...new Set([...trips].sort((a, b) => b.start.localeCompare(a.start)).map((t) => t.title))].slice(0, 4); // 押すと名前で探すので、同じ名前は1つ
  const [y, m, d] = today.split("-").map(Number), before = recentWords();
  const examples = [`${m}/${d}`, `${y - 1}年${m}月`, ...recentPrefs().filter((p) => !before.includes(p)).slice(0, innerWidth < 380 ? 1 : 2)]; // 1行に収まる分だけ
  $("results").replaceChildren(...group("前に探したことば", before, "word"), ...group("日付や県名でも探せます", examples, "word"), ...group("よく行く所", often, "place"), ...group("最近のまとめ", names, "trip"));
}

function renderFilters(list) {
  const years = [...new Set(list.map((e) => e.date.slice(0, 4)))].sort().reverse();
  if (searchYear && !years.includes(searchYear)) searchYear = "";
  const chip = (label, on, pick) => { const b = button("", "", () => { pick(); searchAgain(); }); b.textContent = label; b.setAttribute("aria-pressed", on); return b; };
  $("search-filters").replaceChildren(
    chip("すべて", !searchYear && !photosOnly, () => { searchYear = ""; photosOnly = false; }),
    chip(`写真あり ${list.filter((e) => e.photos.length).length}`, photosOnly, () => { photosOnly = !photosOnly; }),
    ...(years.length > 1 ? years.map((y) => chip(`${y}年 ${list.filter((e) => e.date.startsWith(y)).length}`, searchYear === y, () => { searchYear = searchYear === y ? "" : y; })) : []));
}

/** ことばや絞り込みを変えたとき。はじめの件数・いちばん上から見せる */
function searchAgain() {
  resultLimit = RESULT_STEP;
  guessLimit = GUESS_STEP;
  renderSearch();
  $("results").scrollTop = 0;
}

/* ---------- 県名から探す ---------- */

/** 日記に出てくるスポットの県の見当を、日記ごとにつける。戻り値は (日記, スポット) => [{ pref, why }] */
function prefGuesser() {
  const byDay = Map.groupBy(entries, (e) => e.date);
  const near = (list) => (list ?? []).map((e) => ({ text: ownWords(e.text), min: minutesOf({ date: e.date, time: timeOf(e) }) }));
  const days = new Map();
  const dayOf = (key) => { if (!days.has(key)) days.set(key, near(byDay.get(key))); return days.get(key); };
  return (e, spot) => spot.pref ? [{ pref: spot.pref, why: "自分で選んだ県", sure: true }] : guessPref({
    name: spot.name, text: ownWords(e.text), min: minutesOf({ date: e.date, time: timeOf(e) }), around: (n) => dayOf(n ? addDays(e.date, n) : e.date), title: tripsOn(e.date)[0]?.title,
  });
}

/** スポットの県。何度も行った所は、多いほうの県だけにする（たまたま旅先でも寄った店が並ばないように） */
function prefsOfSpots(list) {
  const guess = prefGuesser(), out = new Map();
  for (const e of list) for (const spot of new Set(spotsIn(e).map((x) => x.spot))) {
    const found = guess(e, spot);
    if (!found.length) continue;
    const box = out.get(spot) ?? { spot, seen: 0, prefs: new Map() };
    out.set(spot, box);
    box.seen++;
    for (const { pref, why, sure } of found) {
      const at = box.prefs.get(pref) ?? { count: 0, why, sure, days: [] };
      box.prefs.set(pref, at);
      at.count++;
      at.days.push(e);
    }
  }
  return out;
}

/** スポット → いちばんありそうな県（分からなければ空）。全部の日記を見て時間がかかるので、スポットを見つけ直すまで使い回す */
let areaMap = null, areaFrom = null;
function areaOf(spot) {
  if (areaFrom !== spots) {
    areaFrom = spots;
    areaMap = new Map([...prefsOfSpots(entries).values()].flatMap(({ spot, prefs }) => {
      const [pref, { sure }] = [...prefs].sort((a, b) => b[1].count - a[1].count)[0];
      return isChain(spot.name) && !sure ? [] : [[spot, pref]]; // どこにでもある店は、県を決めない
    }));
  }
  return spot.pref ?? areaMap.get(spot) ?? "";
}

/** その県にありそうな所。泊まった所、まとめ、そのほかのスポットの順。rest は県名のほかに入れたことば。days は、それが出てくる日記（新しい順） */
function inPref({ pref, short }, rest) {
  const newest = (list) => list.sort((a, b) => inOrder(b, a));
  const spotsThere = [...prefsOfSpots(entries).values()].flatMap(({ spot, seen, prefs }) => {
    const at = prefs.get(pref);
    if (!at || at.count < seen * 0.34 || (isChain(spot.name) && !at.sure) || spot.name.includes(short)) return [];
    const stay = isLodging(spot.name);
    const words = stay ? rest.filter((w) => !lodgingWord(w)) : rest; // 「静岡 ホテル」で、旅館や民宿も出す
    const days = newest(at.days.filter((e) => matches(`${spot.name}\n${e.text}`, words)));
    return days.length ? [{ spot, name: spot.name, why: at.why, sure: at.sure, stay, days }] : [];
  });
  const tripsThere = trips.flatMap((trip) => {
    if (trip.title.includes(short) || !matches(trip.title, rest)) return [];
    const days = newest(entriesIn(trip));
    const named = areasIn(trip.title), names = [...named, ...days.flatMap((e) => areasIn(ownWords(e.text)))];
    const there = names.filter((x) => x.pref === pref);
    if (!days.length || !there.length || there.length < names.length * 0.34) return [];
    return [{ trip, name: trip.title, why: `${named.some((x) => x.pref === pref) ? "名前" : "日記"}に「${there[0].name}」`, days }];
  });
  return [...spotsThere, ...tripsThere].sort((a, b) => !!b.stay - !!a.stay || !!b.trip - !!a.trip || inOrder(b.days[0], a.days[0]));
}

const tripKeys = (t) => Array.from({ length: Math.min(dayNumber(t.start, t.end), 400) }, (_, i) => addDays(t.start, i));

/** 1件も無いとき、次にどうすれば見つかるかを出す。絞り込みを外す・ことばを1つずつ・ことばを短く、の順に、本当に見つかるものだけ */
function nothingFound(words, typed, narrowed) {
  const texts = entries.map((e) => normalize(e.text));
  const count = (w) => { const on = dateWord(w); return entries.reduce((n, e, i) => n + (texts[i].includes(w) || !!on?.(e.date)), 0); };
  const chip = (label, n, go) => { const b = button("word", "", go); b.append(label, el("small", "", `${n.toLocaleString()}件`)); return b; };
  const use = (w) => () => { $("query").value = w; searchYear = ""; photosOnly = false; searchAgain(); };
  const ways = [];
  if (narrowed) {
    const n = entries.filter((e, i) => words.every((w) => texts[i].includes(w) || dateWord(w)?.(e.date))).length;
    if (n) ways.push(chip("年や写真で絞らずに探す", n, () => { searchYear = ""; photosOnly = false; searchAgain(); }));
  }
  if (words.length > 1) for (const w of words) { const n = count(w); if (n) ways.push(chip(`「${w}」だけで探す`, n, use(w))); }
  if (!ways.length) for (const w of typed) {
    const letters = [...w], parts = [];
    for (let size = letters.length - 1; size >= 2; size--) parts.push(letters.slice(0, size).join(""), letters.slice(-size).join(""));
    const near = [...new Set(parts)].map((p) => [p, count(p)]).filter(([, n]) => n).slice(0, 2);
    ways.push(...near.map(([p, n]) => chip(`「${p}」で探す`, n, use(p))));
  }
  const box = el("div", "chips wrap");
  box.append(...ways);
  return ways.length ? [el("h3", "year", "こうすると見つかります"), box] : [el("p", "tip", "ひらがな・漢字・カタカナを変えるか、短いことばで試してみてください。")];
}

const GUESS_STEP = 4; // はじめに出す候補の数。書いてある日記が下へ押しやられないように
let guessLimit = GUESS_STEP;

function renderSearch() {
  updateSpots();
  const words = toWords($("query").value);
  resultWatch?.disconnect();
  $("search-filters").hidden = !words.length;
  if (!words.length) {
    $("search-count").textContent = "";
    renderSearchStart();
    return;
  }
  // 「2025年12月」「12/25」のような語は、その日の日記にも当てる
  const days = words.map((w) => [w, dateWord(w)]).filter(([, on]) => on);
  // 「静岡県」「しずおか」と入れても、「静岡」と書いた日記に当てる
  const pref = words.map(prefWord).find(Boolean);
  const typed = words.filter((w) => !days.some(([d]) => d === w)), isPref = (w) => pref && prefWord(w) === pref;
  const plain = [...new Set(typed.flatMap((w) => (isPref(w) ? [normalize(pref.short), w] : [w])))]; // 印を付けることば
  const has = (text) => { const t = normalize(text); return typed.every((w) => t.includes(w) || (isPref(w) && t.includes(normalize(pref.short)))); };
  const all = entries.filter((e) => (!typed.length || has(e.text)) && days.every(([w, on]) => on(e.date) || matches(e.text, [w])));
  // 県名は書いていなくても、その県にありそうな所。書いてある日記とは、札と見出しで分ける
  const likely = pref ? inPref(pref, words.filter((w) => prefWord(w) !== pref && !days.some(([d]) => d === w))) : [];
  renderFilters(likely.length ? [...new Set([...all, ...likely.flatMap((g) => g.days)])] : all);
  const narrowed = !!searchYear || photosOnly;
  const foundTrips = narrowed ? [] : trips.filter((t) => typed.length ? has(t.title) && days.every(([, on]) => tripKeys(t).some(on)) : matches(t.title, words)).sort((a, b) => b.start.localeCompare(a.start));
  const found = all.filter((e) => (!searchYear || e.date.startsWith(searchYear)) && (!photosOnly || e.photos.length)).sort((a, b) => inOrder(b, a));
  const foundSpots = narrowed ? [] : spots.filter((s) => [s.name, ...s.aliases].some((n) => typed.length ? has(n) : matches(n, words)));
  const total = found.length;
  const foundTopics = photosOnly ? [] : topics.filter((t) => t.text && (!searchYear || t.id.startsWith(searchYear)) && (!typed.length || has(t.text)) && days.every(([, on]) => on(t.id))).sort((a, b) => b.id.localeCompare(a.id));
  const kept = (e) => (!searchYear || e.date.startsWith(searchYear)) && (!photosOnly || e.photos.length) && days.every(([, on]) => on(e.date));
  const guessed = likely.map((g) => ({ ...g, days: g.days.filter(kept) })).filter((g) => g.days.length);
  $("search-count").textContent = guessed.length ? "" : !total ? (foundTrips.length + foundSpots.length + foundTopics.length ? "" : "見つかりませんでした。")
    : `日記${total.toLocaleString()}件`;
  // labels: [種類, 文字]。種類は diary / trip / in-trip / spot
  const row = (labels, note, text, onClick) => {
    const b = button("result", "", onClick);
    const box = el("div");
    const head = el("small");
    head.append(...labels.map(([kind, label]) => el("span", `tag ${kind}`, label)), note);
    box.append(head, marked(text, [...plain, ...days.map(([w]) => w)]));
    b.append(box);
    return b;
  };
  let month;
  const jump = el("div", "chips");
  jump.append(...foundTrips.map((t) => { const b = button("trip", "", () => { keepWord(); openTrip(t.id); }); b.append(tripName(t)); return b; }),
    ...foundSpots.map((s) => { const b = button("place", "", () => { keepWord(); openSpot(s.id); }); b.append(s.name, el("small", "", `${visitsOf(s).length}回`)); return b; }));
  const rows = (list) => list.flatMap((e) => {
    const onDay = days.length && days.some(([, on]) => on(e.date));
    const note = el("span");
    note.append(onDay ? el("mark", "", dayText(e.date)) : dayText(e.date), ` ${timeOf(e)}`);
    const b = row([...(guessed.length ? [["exact", "一致"]] : []), ...whereTags(e).filter(([kind]) => kind !== "diary")], note, e.text, () => { keepWord(); goToEntry(e, plain); });
    b.dataset.id = e.id;
    if (e.photos.length) b.append(thumbImage(e.photos[0]));
    const m = e.date.slice(0, 7);
    const head = m !== month ? [el("h3", "year", `${m.slice(0, 4)}年${Number(m.slice(5))}月`)] : [];
    month = m;
    return [...head, b];
  });
  const headline = (title, note) => { const h = el("h3", "group", title); h.append(el("small", "", note)); return h; };
  const guessRow = (g) => {
    const b = button("result guess", "", () => { keepWord(); if (g.trip) openTrip(g.trip.id); else openSpot(g.spot.id); });
    const box = el("div"), head = el("small");
    head.append(g.sure ? el("span", "tag exact", pref.pref) : el("span", "tag maybe", "候補"), el("span", "", `${g.stay ? "泊まった所・" : g.trip ? "まとめ・" : ""}${formatDate(g.days[0].date)}`));
    box.append(head, el("p", "", g.name), el("small", "why", g.why));
    b.append(box);
    const face = g.trip ? coverOf(g.trip, g.days) : g.days.find((e) => e.photos.length)?.photos[0];
    if (face) b.append(thumbImage(face));
    return b;
  };
  const guesses = guessed.slice(0, guessLimit).map(guessRow);
  if (guessed.length > guessLimit) {
    const more = button("text wide", "", () => { more.replaceWith(...guessed.slice(guessLimit).map(guessRow)); guessLimit = Infinity; });
    more.textContent = `ほかの候補も見る（あと${guessed.length - guessLimit}件）`;
    guesses.push(more);
  }
  $("results").replaceChildren(
    ...(guesses.length && jump.childElementCount ? [jump] : []),
    ...(guesses.length ? [headline(`${pref.pref}にありそうな所`, `候補 ${guessed.length}件`), ...guesses, headline(`「${pref.short}」と書いてある日記`, total ? `一致 ${total.toLocaleString()}件` : "ありません")] : []),
    ...(!guesses.length && jump.childElementCount ? [jump] : []),
    ...(foundTopics.length ? [headline("トピック", `${foundTopics.length}件`), ...foundTopics.slice(0, 10).map((t) => row([["topic", "トピック"]], el("span", "", formatDate(t.id)), t.text, () => { keepWord(); goToDay(t.id); })), ...(total ? [headline("日記", `${total.toLocaleString()}件`)] : [])] : []),
    ...rows(found.slice(0, resultLimit)),
    ...(total + guessed.length + foundTrips.length + foundSpots.length + foundTopics.length ? [] : nothingFound(words, typed, narrowed)));
  if (total <= resultLimit) return;
  // 下に近づいたら続きを足す。止まって見えたときのために、押せるボタンにもしておく
  const more = button("text wide", "", () => {
    more.before(...rows(found.slice(resultLimit, resultLimit + RESULT_STEP)));
    resultLimit += RESULT_STEP;
    if (total <= resultLimit) { resultWatch.disconnect(); more.remove(); } else label();
  });
  const label = () => { more.textContent = `続きを見る（あと${(total - resultLimit).toLocaleString()}件）`; };
  label();
  $("results").append(more);
  resultWatch = new IntersectionObserver((seen) => { if (seen.at(-1).isIntersecting) more.click(); }, { root: $("results"), rootMargin: "0px 0px 1200px" });
  resultWatch.observe(more);
}

/** 範囲の文字を <mark> で包む。スポットのリンクをまたぐときは、文字の部品ごとに分ける */
function tint(ranges) {
  const parts = ranges.flatMap((r) => {
    const top = r.commonAncestorContainer, walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT), nodes = top.nodeType === 3 ? [top] : [];
    if (!nodes.length) while (walk.nextNode()) if (r.intersectsNode(walk.currentNode)) nodes.push(walk.currentNode);
    return nodes.map((n) => [n, n === r.startContainer ? r.startOffset : 0, n === r.endContainer ? r.endOffset : n.length]);
  }).filter(([, from, to]) => to > from);
  for (const [node, from, to] of parts.reverse()) {
    const word = node.splitText(from), mark = el("mark");
    word.splitText(to - from);
    word.replaceWith(mark);
    mark.append(word);
  }
}

/** 飛んだ先の日記の中で、探したことばに印を付け、はじめの1つが見える所まで動かす。長い日記の終わりのほうに当たっても迷わないように */
function showWords(row, words) {
  const box = row.querySelector(".words");
  if (!box) return false;
  const nodes = [], walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest(".sent, .photos") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  while (walk.nextNode()) nodes.push(walk.currentNode);
  const place = (at, end) => { // 何文字目かを、文の部品の中の位置に直す
    for (const n of nodes) { if (at < n.length || (end && at === n.length)) return [n, at]; at -= n.length; }
  };
  const ranges = hitRanges(nodes.map((n) => n.data).join(""), words).map(([from, to]) => {
    const range = document.createRange();
    range.setStart(...place(from));
    range.setEnd(...place(to, true));
    return range;
  });
  if (!ranges.length) return false;
  tint(ranges);
  const view = $("timeline").getBoundingClientRect(), at = box.querySelector("mark").getBoundingClientRect();
  $("timeline").scrollTop += at.top - view.top - view.height * 0.35;
  return true;
}

function goToEntry(entry, words = []) {
  if (monthView) setMonthView(false); // カレンダーの下には先頭の数件しか出ないので、すべて出る方で見せる
  goToDay(entry.date, entry.id);
  const row = [...$("timeline").querySelectorAll(".entry")].find((r) => r.dataset.id === entry.id);
  if (!row) return;
  if (!showWords(row, words)) row.scrollIntoView({ block: "center" });
  row.classList.add("found");
}

$("open-search").addEventListener("click", () => {
  dropWay();
  renderSearch(); // 前に探したことばは残しておく
  $("search").showModal();
  $("query").focus();
  $("query").select();
});
$("query").addEventListener("input", searchAgain);
// 一覧を指で動かし始めたら、キーボードを閉じて広く見せる
for (const [list, field] of [["results", "query"], ["trips", "unit-query"], ["trip", "trip-query"]]) {
  $(list).addEventListener("touchmove", () => { if (document.activeElement === $(field)) { if (field === "query") keepWord(); $(field).blur(); } }, { passive: true });
}
$("search-form").addEventListener("submit", (e) => { e.preventDefault(); keepWord(); $("query").blur(); });

/* 「‹」「›」で日や年を変える画面は、どれも左右に払っても変えられる */
for (const [page, list, prev, next, name] of [
  ["sameday", "sameday-list", "sameday-prev", "sameday-next", (way) => { const [m, d] = addDays(`2024-${sameDay}`, way).slice(5).split("-").map(Number); return `${m}月${d}日`; }],
  ["year", "year-body", "year-prev", "year-next", (way) => `${Number(yearOpen) + way}年`],
  ["month", "month-grid", "prev-year", "next-year", (way) => `${parseInt($("month-title").textContent, 10) + way}年`],
]) {
  const sign = el("p", "");
  sign.id = `${page}-sign`;
  sign.hidden = true;
  sign.setAttribute("aria-hidden", "true");
  $(page).append(sign);
  const of = (way) => $(way < 0 ? prev : next);
  sideTurn($(list), sign, { usable: () => true, name: (way) => (of(way).disabled ? "" : name(way)), go: (way) => of(way).click() });
}

/* ---------- 週・月を左右にめくる。上下で週とカレンダーを切り替える ---------- */

(() => {
  const area = $("weeks");
  const track = $("track");
  let startX = null, startY = 0, dx = 0, dragging = false, turned = false, busy = false;

  const settle = (dir) => {
    busy = true;
    track.style.transition = "transform .22s ease-out";
    track.style.transform = `translateX(${(-1 - dir) * 100 / 3}%)`;
    setTimeout(() => {
      track.style.transition = track.style.transform = "";
      busy = false;
      if (dir && monthView) turnMonth(dir);
      else if (dir) select(addDays(selected, dir * 7));
    }, 230);
  };

  area.addEventListener("pointerdown", (e) => {
    if (busy || !e.isPrimary) return;
    startX = e.clientX; startY = e.clientY; dx = 0; dragging = turned = false;
  });
  area.addEventListener("pointermove", (e) => {
    if (startX === null) return;
    dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (!dragging && Math.abs(dy) > 28 && Math.abs(dy) > Math.abs(dx) * 1.5) {
      startX = null;
      turned = true;
      if (dy > 0 !== monthView) setMonthView(dy > 0);
      return;
    }
    if (!dragging) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - startY)) return;
      dragging = true;
      area.setPointerCapture(e.pointerId);
    }
    track.style.transform = `translateX(calc(-33.3333% + ${dx}px))`;
  });
  const end = (e) => {
    if (startX === null) return;
    startX = null;
    if (!dragging) return;
    const far = e.type === "pointerup" && Math.abs(dx) > area.clientWidth * 0.18;
    settle(far ? (dx < 0 ? 1 : -1) : 0);
  };
  area.addEventListener("pointerup", end);
  area.addEventListener("pointercancel", end);
  // めくった指を離したときに、日付を押したことにしない
  area.addEventListener("click", (e) => { if (dragging || turned) { e.stopPropagation(); dragging = turned = false; } }, true);
})();

/* ---------- いちばん上へ戻る ---------- */

for (const id of ["timeline", "results", "trips", "trip", "spot"]) {
  const box = $(id);
  const host = el("div", "to-top");
  const up = button("", "いちばん上へ戻る", () => { box.scrollTop = 0; }); // なめらかに動かすと、途中で写真が読み込まれたときに止まってしまう
  up.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 19V6M6 12l6-6 6 6M5 3h14"/></svg>';
  up.hidden = true;
  host.append(up);
  // 画面（dialog）そのものが動くものは中に、一覧だけが動くものはそのすぐ下に置く
  if (box.matches("dialog")) box.append(host); else box.after(host);
  box.addEventListener("scroll", () => {
    const { scrollTop: at, clientHeight: tall, scrollHeight: all } = box;
    const tail = box.querySelector(":scope > .strip, :scope > .past-card, :scope > .pager"); // その日の終わり。「〇年分を読む」に重ねない
    up.hidden = at < tall * 0.8 || at + tall > all - 80 || (!!tail && tail.getBoundingClientRect().top < box.getBoundingClientRect().bottom - 8);
  }, { passive: true });
}

/* ---------- 見た目 ---------- */

function applyLayout() {
  for (const id of ["timeline", "trip-days", "spot-days"]) wearLayout($(id), layoutNow());
  $("layouts").hidden = $("layouts-title").hidden = skin !== "nikki";
  for (const b of $("skins").children) b.setAttribute("aria-pressed", b.dataset.is === skin);
  for (const b of $("layouts").querySelectorAll(".layout > button")) b.setAttribute("aria-pressed", b.dataset.layout === layout);
  $("order-old").setAttribute("aria-pressed", !newestFirst);
  $("order-new").setAttribute("aria-pressed", newestFirst);
  $("look-brief").textContent = `${skin === "nikki" ? LAYOUTS[layout] : SKINS[skin]}・${newestFirst ? "新しい順に" : "朝から順に"}`;
  renderTimeline();
}

$("layouts").append(...Object.entries(LAYOUTS).map(([name, label]) => {
  const card = el("div", "layout");
  const sample = el("div");
  sample.inert = true;
  wearLayout(sample, name);
  sample.append(dayBlock(name, todayKey(), [["07:30", "おはよう"], ["12:40", "パンを買った"], ["21:10", "月がきれい"]]
    .map(([time, text]) => entryRow({ time, text, photos: [] }))));
  const choose = button("", "", () => { layout = name; keepSetting("nikki-layout", name); applyLayout(); });
  choose.dataset.layout = name;
  choose.append(el("span", "", label));
  card.append(sample, choose);
  return card;
}));
$("skins").append(...Object.entries(SKINS).map(([is, label]) => {
  const b = button("", "", () => { skin = is; keepSetting("nikki-skin", is); wear(); applyLayout(); });
  b.dataset.is = is;
  const mini = el("span", "mini");
  mini.append(el("i"), el("i"), el("i"), el("i"));
  b.append(mini, el("span", "", label));
  return b;
}));
for (const which of ["old", "new"]) {
  $(`order-${which}`).addEventListener("click", () => { newestFirst = which === "new"; keepSetting("nikki-order", which); applyLayout(); });
}
/* 明るさと文字の大きさ。端末に合わせるときは、夜になって端末が暗くなると、いっしょに暗くなる */
const THEMES = { auto: "端末に合わせる", light: "明るい", dark: "暗い" };
const SIZES = { normal: "標準", large: "大きめ", xl: "特大" };
const FONTS = { normal: "標準", mincho: "明朝" };
const LEADS = { normal: "ふつう", wide: "ゆったり" };
/** 明朝の入っていない端末（Android の一部）では、選んでも変わらない。実際に描いて比べ、違いが無ければそう伝える */
async function noteFont(face) {
  $("font-note").hidden = true;
  if (face !== "mincho") return;
  const draw = (family) => {
    const c = Object.assign(el("canvas"), { width: 96, height: 32 }), g = c.getContext("2d");
    g.font = `30px ${family}`;
    g.fillText("永三国", 2, 27);
    return c.toDataURL();
  };
  const mincho = getComputedStyle(document.documentElement).getPropertyValue("--mincho");
  await document.fonts.load(`30px ${mincho}`, "永三国").catch(() => {});
  $("font-note").hidden = draw(mincho) !== draw("sans-serif");
}
const night = matchMedia("(prefers-color-scheme: dark)");
function wear() {
  const theme = setting("nikki-theme", "auto"), size = setting("nikki-size", "normal");
  const dark = theme === "dark" || (theme === "auto" && night.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.size = size;
  document.documentElement.dataset.skin = skin;
  const face = setting("nikki-face", "normal"), lead = setting("nikki-lead", "normal");
  Object.assign(document.documentElement.dataset, { face, lead });
  $("leads").hidden = $("leads-title").hidden = skin === "memo"; // 罫線に合わせてあるので、行の間は変えられない
  noteFont(face);
  document.querySelector("meta[name=theme-color]").content = getComputedStyle(document.querySelector("header")).backgroundColor;
  keepSetting("nikki-bar", document.querySelector("meta[name=theme-color]").content); // 次に開いたとき、最初の表示から同じ色にする
  for (const [box, now] of [["themes", theme], ["sizes", size], ["fonts", face], ["leads", lead]]) for (const b of $(box).children) b.setAttribute("aria-pressed", b.dataset.is === now);
}
for (const [box, key, list] of [["themes", "nikki-theme", THEMES], ["sizes", "nikki-size", SIZES], ["fonts", "nikki-face", FONTS], ["leads", "nikki-lead", LEADS]]) {
  $(box).append(...Object.entries(list).map(([is, label]) => { const b = button("", "", () => { keepSetting(key, is); wear(); }); b.dataset.is = is; b.textContent = label; return b; }));
}
night.addEventListener("change", wear);
wear();
$("open-settings").addEventListener("click", () => $("settings").showModal());
$("open-look").addEventListener("click", () => $("look-page").showModal());
$("open-backup").addEventListener("click", () => $("backup-page").showModal());
$("open-sync").addEventListener("click", openSync);
startStorageUi(toast);

/* ---------- 控え（日記と写真を1つの ZIP にする） ---------- */

const BACKUP_KEY = "nikki-last-backup";
const countText = (e, t, s) => `日記${e.length.toLocaleString("ja-JP")}件・写真${e.reduce((n, x) => n + x.photos.length, 0).toLocaleString("ja-JP")}枚・まとめ${t.length}件・スポット${s.length}件`;

/** 新旧の端末で見比べられるように、今の件数を出す */
function renderBackupState() {
  const last = setting(BACKUP_KEY, "");
  $("backup-state").textContent = `この端末：${countText(entries, trips, spots)}` + (isDateKey(last) ? `\n前回の書き出し：${formatDate(last)}` : "");
  $("backup-brief").textContent = isDateKey(last) ? `前回の書き出し：${formatDate(last)}` : "まだ書き出していません";
}

function openSync() {
  if (!$("sync-page").open) $("sync-page").showModal();
  renderSync();
}

/** 控えに入れる写真 [{ id, name: ZIP の中での名前 }]。日記に付けたものと、カメラロールから選んだ表紙 */
const backupPhotos = (entries, trips) => [
  ...entries.flatMap((e) => e.photos.map(({ id }) => ({ id, name: `${e.date}_${e.time.replace(":", "")}_${id}` }))),
  ...trips.filter(ownCover).map((t) => ({ id: t.cover, name: `cover_${t.start}_${t.cover}` })),
];
const extension = (blob) => blob.type === "image/webp" ? ".webp" : ".jpg";

let readyBackup = null; // 作り終えて、保存先を選んでもらうのを待っている控え { file, done: 渡せたときの知らせ }
const EXPORT_WORD = "控えを書き出す";
/** 渡せたと分かったときだけ、書き出した日を残す */
async function giveBackup() {
  const { file, done } = readyBackup;
  const how = await handOver(file);
  if (how === "later") { // 作るのに時間がかかると、iPhone は「押した直後」とみなさず、共有の画面を出さない。もう一度押してもらう
    $("export").textContent = "保存先を選ぶ";
    return toast("控えができました。「保存先を選ぶ」を押してください。");
  }
  if (!how) { $("export").textContent = "保存先を選ぶ"; return; } // 取りやめた。もう一度押せば、作り直さずに選べる
  readyBackup = null;
  $("export").textContent = EXPORT_WORD;
  keepSetting(BACKUP_KEY, todayKey());
  renderBackupState();
  toast(done);
}
$("backup-page").addEventListener("close", () => { if (readyBackup) { readyBackup = null; $("export").textContent = EXPORT_WORD; } });

$("export").addEventListener("click", async () => {
  if (readyBackup) return giveBackup();
  if (!entries.length && !trips.length && !topics.length) return toast("まだ日記がありません。");
  $("export").disabled = true;
  try {
    const json = JSON.stringify({ app: "nikki", format: 1, exportedAt: new Date().toISOString(), entries, trips, spots: savedSpots, skips, topics, look: { layout, newestFirst } }, null, 2);
    const files = [{ name: "nikki.json", blob: new Blob([json]) }];
    let missing = 0, small = 0, offline = false;
    const photos = backupPhotos(entries, trips);
    for (const [i, { id, name }] of photos.entries()) {
      if (i % 50 === 0 && i) { $("export").textContent = `写真を集めています…（${i}/${photos.length}枚）`; await new Promise((r) => setTimeout(r)); }
      const photo = await db.get("photos", id);
      if (!photo) { missing++; continue; }
      // 容量のために外してある大きい版は、クラウドから取り寄せて入れる
      if (!photo.full && !offline) {
        $("export").textContent = `写真を取り寄せています…（${i + 1}/${photos.length}枚）`;
        let got = await fetchFull(id);
        // 1回途切れただけで、残りを全部あきらめない
        for (const rest of [2000, 5000, 10000]) {
          if (!got.stop || syncState.phase !== "on") break;
          await new Promise((r) => setTimeout(r, rest));
          got = await fetchFull(id);
        }
        photo.full = got.blob;
        offline = !!got.stop;
      }
      if (photo.full) files.push({ name: "photos/" + name + extension(photo.full), blob: photo.full }); else small++;
      files.push({ name: "thumbs/" + name + extension(photo.thumb), blob: photo.thumb });
    }
    const file = new File([await makeZip(files)], `nikki_${todayKey()}.zip`, { type: "application/zip" });
    readyBackup = { file, done: missing ? `書き出しましたが、写真${missing}枚が見つからず入れられませんでした。` : small ? `書き出しましたが、写真${small}枚は小さい版だけです。つながる所でもう一度書き出すと、大きい版も入ります。` : `${countText(entries, trips, spots)}を書き出しました` };
    $("export").textContent = EXPORT_WORD;
    $("export").disabled = false;
    if (!$("backup-page").open) { readyBackup = null; return toast("控えの画面を閉じたので、書き出しをやめました。"); }
    await giveBackup();
  } catch (err) {
    console.error(err);
    readyBackup = null;
    $("export").textContent = EXPORT_WORD;
    toast(/too large/.test(err?.message) ? "写真が多すぎて、1つの控えにまとめられませんでした。" : "控えを作れませんでした。");
  } finally {
    $("export").disabled = false;
  }
});

/** 渡せたら true、共有の画面で取りやめたら false、もう一度押してもらう必要があれば "later" */
async function handOver(file) {
  // iPhone はホーム画面から開くとダウンロードが効かないことがあるので、共有の画面を使う。Android はダウンロード
  if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err.name === "AbortError") return false;
      if (err.name === "NotAllowedError") return "later";
    }
  }
  const a = el("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

const isPhotoId = (id) => typeof id === "string" && /^\d+-\w+$/.test(id);
const isPhoto = (p) => p && isPhotoId(p.id) && p.w > 0 && p.h > 0;
const isEntry = (x) => x && typeof x.id === "string" && x.id && isDateKey(x.date) && isTime(x.time) &&
  typeof x.text === "string" && Array.isArray(x.photos) && x.photos.every(isPhoto) && (x.text || x.photos.length) &&
  Number.isFinite(x.createdAt) && Number.isFinite(x.updatedAt);
const isFix = (f) => f && typeof f.from === "string" && f.from && typeof f.to === "string" && f.from !== f.to;
const cleanFixes = (list) => (Array.isArray(list) ? list.filter(isFix).map(({ from, to, kept, done }) => ({ from, to, ...(kept === true && { kept }), ...(done === true && { done }) })) : []);
const isTrip = (x) => x && typeof x.id === "string" && x.id && typeof x.title === "string" && x.title &&
  isDateKey(x.start) && isDateKey(x.end) && x.start <= x.end && Number.isFinite(x.updatedAt);

const isTowns = (x) => !!x && typeof x === "object" && !Array.isArray(x) && Object.entries(x).every(([day, code]) => isDateKey(day) && /^(?:\d{5})?$/.test(code));

const isName = (n) => typeof n === "string" && [...n.trim()].length >= MIN_NAME;
const isSpot = (x) => x && typeof x.id === "string" && x.id && isName(x.name) &&
  Array.isArray(x.aliases) && x.aliases.every(isName) && Array.isArray(x.excluded) && Number.isFinite(x.updatedAt);

// 今あるものは消さない。同じものは、あとから直したほうを残す
const newerThan = (current, incoming) => {
  const known = new Map(current.map((x) => [x.id, x.updatedAt]));
  return incoming.filter((x) => !known.has(x.id) || known.get(x.id) < x.updatedAt);
};
const merge = (current, changed) => [...new Map([...current, ...changed].map((x) => [x.id, x])).values()];

$("import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (file) importBackup(file);
});

async function importBackup(file) {
  const fresh = !entries.length; // 日記がまだ無い端末なら、引き継ぎとして見た目も移す
  let zip, newEntries, newTrips, newSpots, newSkips, newTopics, look, nFixes = 0, odd = 0;
  try {
    zip = await readZip(file);
    const data = JSON.parse(new TextDecoder().decode(await zip.get("nikki.json")()));
    if (data.app !== "nikki" || ![data.entries, data.trips, data.spots].every(Array.isArray)) throw new Error("not a nikki backup");
    // 形のおかしいものが混ざっていても、そこだけ飛ばして、残りは戻す
    const good = (list, is) => { const ok = list.filter(is); odd += list.length - ok.length; return ok; };
    [data.entries, data.trips, data.spots] = [good(data.entries, isEntry), good(data.trips, isTrip), good(data.spots, isSpot)];
    if (odd && !data.entries.length && !data.trips.length && !data.spots.length) throw new Error("not a nikki backup");
    look = data.look;
    newEntries = newerThan(entries, data.entries)
      .map(({ id, date, time, timeSet, text, photos, star, tour, fixes, spent, poop, createdAt, updatedAt }) => withFixes({ id, date, time, ...(timeSet === true && { timeSet }), text, photos: photos.map(({ id, w, h, inside, face, taken }) => ({ id, w, h, ...(isTaken(taken) && { taken }), ...(inside === true && { inside }), ...(face === true && { face }) })), ...(star === true && { star }), ...((tour === "no" || isDateKey(tour)) && { tour }), ...(cleanSpent(spent).length && { spent: cleanSpent(spent) }), ...(typeof poop === "boolean" && { poop }), createdAt, updatedAt }, cleanFixes(fixes)));
    newTrips = newerThan(trips, data.trips).map(({ id, title, start, end, startTime, endTime, cover, coverPhoto, towns, updatedAt }) => ({ id, title, start, end, ...(isTime(startTime) && { startTime }), ...(isTime(endTime) && { endTime }), ...(isPhotoId(cover) && { cover }), ...(isPhoto(coverPhoto) && coverPhoto.id === cover && { coverPhoto: { id: cover, w: coverPhoto.w, h: coverPhoto.h } }), ...(isTowns(towns) && { towns }), updatedAt }));
    // 別の端末で同じ名前を登録していたら、今あるほうを使う
    newSpots = newerThan(savedSpots, data.spots)
      .filter((x) => { const s = findByName(x.name); return !s || s.auto || s.id === x.id; })
      .map(({ id, name, aliases, excluded, again, hidden, pref, updatedAt }) => ({ id, name, aliases, excluded, ...(Array.isArray(again) && again.length && { again: again.filter((x) => typeof x === "string") }), ...(hidden === true && { hidden }), ...(PREFS.includes(pref) && { pref }), updatedAt }));
    newSkips = newerThan(skips, (Array.isArray(data.skips) ? data.skips : []).filter((x) => x && typeof x.word === "string" && x.word && typeof x.core === "string" && x.core && x.id === `skip:${x.core}` && Number.isFinite(x.updatedAt)))
      .map(({ id, word, core, updatedAt }) => ({ id, word, core, updatedAt }));
    newTopics = newerThan(topics, (Array.isArray(data.topics) ? data.topics : []).filter((x) => x && (isDateKey(x.id) || (x.id === MEMO && typeof x.memo === "string")) && typeof x.text === "string" && Number.isFinite(x.updatedAt)))
      .map(({ id, text, auto, later, memo, learned, updatedAt }) => ({ id, text: id === MEMO ? "" : text.trim(), ...(id === MEMO && { memo, learned: Number.isFinite(learned) ? learned : 0 }), ...(typeof auto === "string" && { auto }), ...(later === true && { later }), updatedAt }));
    // 打ち間違いの候補 [{ id: 日記, from, to }]。前に出したもの、無視した所、もう直っているものは足さない
    for (const [id, list] of Map.groupBy(Array.isArray(data.fixes) ? data.fixes.filter(isFix) : [], (f) => f.id)) {
      const incoming = newEntries.find((x) => x.id === id);
      const e = incoming ?? entries.find((x) => x.id === id);
      const add = e ? cleanFixes(list).filter((f) => e.text.includes(f.from) && !alreadySeen(e, f) && !typoCheck.isSkipped(e.text, f, ignored())) : [];
      if (!add.length) continue;
      nFixes += add.length;
      const next = { ...e, fixes: [...(e.fixes ?? []), ...add], updatedAt: incoming ? e.updatedAt : stamp(e) };
      newEntries = incoming ? newEntries.map((x) => (x === incoming ? next : x)) : [...newEntries, next];
    }
  } catch (err) {
    console.error(err);
    return toast("このファイルは、にっきの控えとして読めませんでした。");
  }
  $("import").disabled = true;
  try { await bringIn(); } finally { $("import").disabled = false; }

  async function bringIn() {
    const nothingNew = !newEntries.length && !newTrips.length && !newSpots.length && !newSkips.length && !newTopics.length;
    // 同期したあとの端末に無いものは、消したものかもしれない。控えから戻すときは「いま戻した」ことにして、消した知らせに負けないようにする
    if (hasSynced() || await db.getSync("synced")) { // 共有から開いたときは、まだ同期が始まっていない
      const back = (current, list) => { const known = new Set(current.map((x) => x.id)); return list.map((x) => (known.has(x.id) ? x : revived(x))); };
      [newEntries, newTrips, newSpots, newSkips, newTopics] = [back(entries, newEntries), back(trips, newTrips), back(savedSpots, newSpots), back(skips, newSkips), back(topics, newTopics)];
    }
    // 日記を先に入れる。写真の途中で空きが無くなったり、壊れた写真があったりしても、文は残るように
    if (!nothingNew && !(await attempt(() => db.putAll({ entries: newEntries, trips: newTrips, spots: newSpots, skips: newSkips, topics: newTopics })))) return;
    entries = merge(entries, newEntries);
    trips = merge(trips, newTrips);
    skips = merge(skips, newSkips);
    topics = merge(topics, newTopics);
    setSpots(merge(savedSpots, newSpots));
    if (!nothingNew) refresh(); // 写真を入れ終わるのを待たずに、文を読めるようにする
    if (zip.size > 100) toast("写真を入れています。このまま少しお待ちください。");
    const { back, missing, broken, full } = await photosFrom(zip, newEntries, newTrips);
    if (nothingNew && !back) return toast(full ? "端末の空きが足りないため、写真を戻せませんでした。" : "新しく読み込むものはありませんでした。");
    if (fresh && look && Object.hasOwn(LAYOUTS, look.layout)) {
      layout = look.layout;
      newestFirst = look.newestFirst === true;
      keepSetting("nikki-layout", layout);
      keepSetting("nikki-order", newestFirst ? "new" : "old");
      applyLayout();
    }
    refresh();
    navigator.storage?.persist?.().catch(() => {});
    if (nFixes) return toast(`打ち間違いの候補${nFixes}件を読み込みました`, "見る", () => {
      for (const d of document.querySelectorAll("dialog[open]")) d.close();
      $("open-trips").click();
      $("tab-fixes").click();
    });
    const notes = [missing && `写真${missing}枚は控えに入っていませんでした`, broken && `写真${broken}枚は壊れていて読めませんでした`, odd && `読めない記録${odd}件を飛ばしました`, full && "端末の空きが足りず、写真の一部を入れられませんでした"].filter(Boolean);
    toast((nothingNew ? `写真${back}枚を戻しました` : `${countText(newEntries, newTrips, newSpots.filter((s) => !s.hidden))}を読み込みました`) + (notes.length ? `（${notes.join("。")}）` : ""));
  }
}

/** 控えの写真のうち、この端末に無いものと、大きい版が欠けているものを入れる。前からある日記の写真も見る（写真だけを失った端末を戻せるように）。
    日記の日時を直すと控えの中での名前と合わなくなるので、写真の id で探す */
async function photosFrom(zip, newEntries, newTrips) {
  const byId = { "photos/": new Map(), "thumbs/": new Map() };
  for (const [name, read] of zip) {
    const m = name.match(/^(photos\/|thumbs\/).*_(\d+-\w+)\.\w+$/);
    if (m) byId[m[1]].set(m[2], read);
  }
  const had = new Map((await db.getInParts("photos")).map((p) => [p.id, !!p.full]));
  const fresh = new Set(backupPhotos(newEntries, newTrips).map((p) => p.id));
  const out = { back: 0, missing: 0, broken: 0, full: false };
  for (const id of new Set(backupPhotos(entries, trips).map((p) => p.id))) {
    if (had.get(id)) continue;
    const read = async (folder) => {
      const bytes = await byId[folder].get(id)?.();
      return bytes && new Blob([bytes], { type: imageType(bytes) });
    };
    if (!byId["thumbs/"].has(id) || (had.has(id) && !byId["photos/"].has(id))) { if (fresh.has(id) && !had.has(id)) out.missing++; continue; }
    let thumb, big, bad = false;
    try { thumb = await read("thumbs/"); } catch (err) { console.error(err); bad = true; }
    try { big = await read("photos/"); } catch (err) { console.error(err); bad = true; } // 小さい版だけでも戻す
    if (bad) out.broken++;
    if (!thumb || (had.has(id) && !big)) continue;
    try { await db.put("photos", { id, thumb, ...(big && { full: big }) }); out.back++; } catch (err) { console.error(err); out.full = true; break; }
  }
  if (out.back) recheckCloud(); // クラウドからも無くなっていれば、送り直す
  return out;
}

/* ---------- 共有 ---------- */

/** Android の共有メニューから渡されたもの。控えの ZIP は読み込みへ、文と写真は書く欄へ */
async function takeShared() {
  if (!new URLSearchParams(location.search).has("shared")) return;
  history.replaceState(null, "", "./");
  const cache = await caches.open("shared-to-nikki");
  const text = await (await cache.match("./shared/text"))?.text();
  const files = [];
  for (const key of await cache.keys()) if (key.url.includes("/shared/file-")) files.push(await (await cache.match(key)).blob());
  await caches.delete("shared-to-nikki");
  const images = files.filter((f) => f.type.startsWith("image/"));
  const backup = files.find((f) => !f.type.startsWith("image/"));
  if (backup) return importBackup(backup);
  if (text) {
    $("draft").value = [$("draft").value.trimEnd(), text].filter(Boolean).join("\n");
    draftGuard.start($("draft").value, { forget: false });
    when ??= clockNow();
    renderWhen();
    fitDraft();
    keepDraft();
  }
  if (images.length) await sortOrAdd(draftPhotos, images);
}

/* ---------- ホーム画面の「書く」（Android） ---------- */

// アプリのアイコンを長押しして出る「書く」は、manifest の shortcuts から「./#write」を開く。
// 「?write」ではなく「#」にしてあるのは、開いたままのアプリを読み込み直さずに済むから。Android の Chrome は、
// 読み込んでから一度も画面に触れていないページではキーボードを出さないので、読み込み直すたびに1回余計に押すことになる
const WRITE = "#write";

/** 今日の日記を出して、書く欄に入っておく。開いていた画面は閉じる（直しかけの日記は、今までどおり戻れる） */
function openToWrite() {
  if (ranging) stopRange();
  goToDay(todayKey());
  enterDraft();
  if (!document.hasFocus()) window.addEventListener("focus", () => enterDraft(), { once: true }); // まだ前に出てきていないとき
}

/** 起動した直後はキーボードを出せないので、最初に日記の並びのどこを押しても、書く欄を押したことにする。送って読み始めたら、ふだんどおりに戻す */
function firstTapWrites() {
  if ((navigator.userActivation?.hasBeenActive ?? true) || !matchMedia("(pointer: coarse)").matches) return;
  const stop = new AbortController(), on = { capture: true, signal: stop.signal };
  const inList = (e) => $("timeline").contains(e.target);
  document.addEventListener("touchmove", () => stop.abort(), { ...on, passive: true });
  document.addEventListener("mousedown", (e) => { if (inList(e)) e.preventDefault(); }, on); // 欄から離れて、いったん1行の帯に戻るのを防ぐ
  document.addEventListener("click", (e) => {
    stop.abort();
    if (!inList(e)) return;
    e.preventDefault();
    e.stopPropagation();
    enterDraft();
  }, on);
}

window.addEventListener("hashchange", () => {
  if (location.hash !== WRITE) return;
  history.back(); // 「書く」を押した回数だけ、Android の「戻る」が余計に要ることのないように
  openToWrite();
});

/* ---------- キーボードと画面の高さ（iPhone） ---------- */

let fitted = 0;
let fittedWidth = 0;
let tallest = 0, tallestWidth = 0; // いまの幅で、いちばん高かったときの画面
let leaving = 0;
let lowest = 0; // キーボードが出ていた間の、いちばん低い高さ。少しずつ閉じていく端末でも、閉じたと分かるように
/** キーボードが閉じたのに、入力欄から離れていないことがある（Android の「戻る」、ATOK などの「×」）。こちらで離れて、1行の帯へ戻す */
function leaveDraft(height) {
  if (window.visualViewport.height < height - 50 || document.hidden) return;
  lowest = window.visualViewport.height;
  const box = document.activeElement;
  if (matchMedia("(pointer: coarse)").matches && ($("composer").contains(box) || box === $("topic-text"))) box.blur();
  setTimeout(tidyDraft, 80); // すでに離れていて、広いまま残っているとき
}
function fitViewport() {
  const vv = window.visualViewport;
  if (!vv || vv.scale > 1.01) return;
  const root = document.documentElement;
  const full = root.clientHeight; // innerHeight は、iOS 26 の全画面表示ではキーボードと一緒に縮むので使えない
  const kb = Math.max(0, full - vv.height - vv.offsetTop);
  root.style.setProperty("--top", `${vv.offsetTop}px`);
  root.style.setProperty("--height", `${vv.height}px`);
  root.style.setProperty("--kb", `${kb}px`);
  // iOS 27 は、キーボードが出ると画面そのものが縮み、full との差が出ない。いちばん高かったときと比べる
  if (vv.width !== tallestWidth) [tallest, tallestWidth] = [0, vv.width];
  tallest = Math.max(tallest, full);
  root.classList.toggle("kb", full - vv.height > 80 || (APPLE && tallest - vv.height > 180));
  // 見える高さが変わったときだけ合わせ直す（上へ送って読み返しているときに、下へ戻さないため）
  if (vv.height === fitted) return;
  clearTimeout(leaving);
  lowest = vv.width === fittedWidth ? Math.min(lowest, vv.height) : vv.height;
  if (vv.height - lowest > 150) leaving = setTimeout(leaveDraft, document.hasFocus() ? 400 : 50, vv.height); // ほかのアプリから戻ったときなど、すぐ出直すことがあるので少し待つ。「×」なら出直さない
  fitted = vv.height;
  fittedWidth = vv.width;
  fitDraft();
  fitEdit();
  fitShot();
}
// 2本指で触れたあと指を離しても、「押した」ことにしない（日記を直す画面などが誤って開くため）
let twoFingers = false;
document.addEventListener("touchstart", (e) => { twoFingers = e.touches.length > 1; }, { passive: true });
document.addEventListener("touchend", (e) => { if (twoFingers && e.cancelable) e.preventDefault(); }, { passive: false });
window.visualViewport?.addEventListener("resize", fitViewport);
window.visualViewport?.addEventListener("scroll", fitViewport);

/* ---------- 新しい版 ---------- */

/** 新しい版があるか調べる。用意ができると controllerchange が起きて、知らせが出る */
let checkedAt = Date.now();
async function checkUpdate() {
  checkedAt = Date.now();
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg) return null;
  await reg.update();
  return !!(reg.installing || reg.waiting) || !$("update").hidden;
}
async function showUpdate() {
  const text = await fetch("./version.js").then((r) => r.text()).catch(() => "");
  const next = text.match(/"(\d+\.\d+\.\d+)"/)?.[1];
  if (next === self.APP_VERSION) return;
  $("update").querySelector("span").textContent = `新しい版${next ? ` ${next}` : ""}があります`;
  $("version-state").textContent = `新しい版${next ? ` ${next}` : ""}があります。押すと更新します`;
  $("update").hidden = false;
}
function applyUpdate() {
  if (addingPhotos || $("import").disabled) return toast("写真や控えを読み込んでいます。終わってから押してください。");
  keepDraft(); // 書きかけは、開き直しても残る
  location.reload();
}
$("update-now").addEventListener("click", applyUpdate);
$("open-version").addEventListener("click", async () => {
  if (!$("update").hidden) return applyUpdate();
  $("version-state").textContent = "確かめています…";
  const found = await checkUpdate().catch(() => undefined);
  if (!$("update").hidden) return;
  $("version-state").textContent = found ? "新しい版を用意しています。少しお待ちください" : found === undefined ? "確かめられませんでした。つながる所でもう一度押してください" : "最新の版です";
});

/** 前に開いたときと版が変わっていたら知らせる */
function tellUpdated() {
  const before = setting("nikki-version", "");
  keepSetting("nikki-version", self.APP_VERSION);
  if (before && before !== self.APP_VERSION) toast(`にっき ${self.APP_VERSION} に更新しました。`);
}

/* 枠は、キーボードで動かしているときだけ出す。指で開いた画面でも、最初のボタンに枠が付いて選ばれたように見えるため */
document.addEventListener("pointerdown", () => document.documentElement.classList.add("touched"), true);
document.addEventListener("keydown", (e) => { if (e.key === "Tab" || e.key.startsWith("Arrow")) document.documentElement.classList.remove("touched"); }, true);

/* ---------- 読み進めている間は、週の並びをたたむ ---------- */

// 高さを変えると読んでいる所がずれるので、日記の一覧を週の並びの下まで敷いておき、上から切り抜いて見せる（--fold が、たためる高さ）
let readAt = 0, byHand = false; // 前に見た位置と、いま指で動かしているか
/** 週の並びを出す。日を選んだときなど */
function showWeek() {
  byHand = false;
  readAt = 0;
  document.body.classList.remove("reading");
}
(() => {
  const box = $("timeline"), head = document.querySelector("header"), bar = head.querySelector(".bar");
  const bottom = (x) => x.getBoundingClientRect().bottom;
  new ResizeObserver(() => document.documentElement.style.setProperty("--fold", `${Math.max(0, Math.round(bottom(head) - bottom(bar)))}px`)).observe(head);
  for (const type of ["touchmove", "wheel"]) box.addEventListener(type, () => { byHand = true; }, { passive: true });
  box.addEventListener("scrollend", () => { byHand = false; });
  box.addEventListener("scroll", () => {
    const at = Math.max(0, Math.min(box.scrollTop, box.scrollHeight - box.clientHeight)), by = at - readAt; // 端で跳ね返る分は数えない
    if (at <= 40) document.body.classList.remove("reading");
    else if (byHand) {
      if (Math.abs(by) < 14) return; // 指の小さな揺れ
      document.body.classList.toggle("reading", by > 0);
    }
    readAt = at;
  }, { passive: true });
  head.addEventListener("focusin", (e) => { if (!bar.contains(e.target) && !e.target.closest("#topic, #topic-form")) showWeek(); }); // キーボードで週の並びへ移ったとき
})();

/* ---------- 起動 ---------- */

/** 古い画面のまま、新しい形で保存された日記を開こうとしたとき。新しい画面を待って、1回だけ開き直す */
async function renew() {
  try {
    if (sessionStorage.getItem("nikki-renewed")) return false;
    sessionStorage.setItem("nikki-renewed", "1");
  } catch { return false; }
  const changed = new Promise((r) => navigator.serviceWorker?.addEventListener("controllerchange", r, { once: true }));
  const reg = await navigator.serviceWorker?.getRegistration().catch(() => null);
  await reg?.update().catch(() => {});
  if (reg?.installing || reg?.waiting) await Promise.race([changed, new Promise((r) => setTimeout(r, 10000))]);
  location.reload();
  return true;
}

async function load() {
  try {
    let e, t, s, k, p, count;
    do { // 読んでいる間に書いたものが、古い一覧に置き換わって消えたように見えないように
      count = db.writeCount();
      [e, t, s, k, p] = await Promise.all([db.getEntries(), db.getAll("trips"), db.getAll("spots"), db.getAll("skips"), db.getAll("topics")]);
    } while (count !== db.writeCount());
    entries = e.map((x) => ({ photos: [], ...x }));
    trips = t;
    savedSpots = s;
    skips = k;
    topics = p;
    renderMemo();
    spotsFrom = null;
    const first = !loaded;
    loaded = true;
    try { sessionStorage.removeItem("nikki-renewed"); } catch { /* なくてもよい */ }
    if (first && !document.querySelector("dialog[open]")) firstLook(); else refresh();
    return true;
  } catch (err) {
    console.error(err);
    if (err?.name === "VersionError" && await renew()) return;
    toast("日記を読み込めませんでした。アプリを開き直してください。");
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  // 日付が変わってから開いたら、今日へ進める（ほかの日を見ていたときはそのまま）
  followToday();
  if (when && draftEmpty() && !when.picked && (waiting || Date.now() - when.at > 180000)) when = clockNow(); // 開いたまま離れていた空の欄
  tidyDraft();
  renderWhen();
  load();
  if (Date.now() - checkedAt > 600000) checkUpdate().catch(() => {}); // 開き直したときにも、新しい版を調べる
});

document.querySelectorAll(".weekdays").forEach((row) => row.append(...WEEKDAYS.map((w, i) => el("span", ["k-sun", , , , , , "k-sat"][i] ?? "", w))));
$("version").textContent = `にっき ${self.APP_VERSION}`;
tellUpdated();
try {
  $("draft").value = localStorage.getItem(DRAFT_KEY) ?? "";
  setDraftStar(localStorage.getItem(DRAFT_STAR_KEY) === "1");
  localStorage.removeItem("nikki-draft-topic"); // 1.39 の「トピックにする」の残り
  when = JSON.parse(localStorage.getItem(DRAFT_WHEN_KEY)); // 下の set が下書きを書き直すので、先に読む
  if (when && when.on === when.day && when.day < todayKey()) when.on = todayKey(); // 開いたまま日付が変わったとき（followToday）と同じにする
  draftPhotos.set(JSON.parse(localStorage.getItem(DRAFT_PHOTOS_KEY)) ?? []);
  draftGuard.start($("draft").value, { forget: false });
} catch { /* 下書きなし */ }
fitViewport();
fitDraft();
applyLayout();
render();
if (location.hash === WRITE) { // 日記を読み込むのを待たずに、書く欄を開く
  history.replaceState(null, "", "./");
  openToWrite();
  firstTapWrites();
}
load().then(async (ok) => {
  if (!ok) return;
  toLatest();
  offerKeptEdit();
  // どれかでつまずいても、同期は始める
  await takeShared().catch(console.error);
  await findRest().catch(console.error);
  await tidyPhotos().catch(console.error);
  if (weatherOnUse()) openTowns().catch(console.error); // 開いたときに、待たずに出せるように
  // 掃除が済んでから始める（同期で届いた写真を、使っていないものと間違えて消さないように）
  await startSyncUi(toast, { pulled: load, photo: arrived, trimmed: refreshStorage, open: openSync, changed() { watchUnsent(); driveChanged(); autoSoon(); },
    driveLinked() { openStorage(); toast("つながりました。写真を写し始めます"); }, driveFailed(why) { openStorage(); toast(why); } });
}).catch(console.error);
/** 使っていない写真の掃除は、控えではなく元の日記を見てから（控えに漏れがあると、使っている写真まで消してしまうため） */
async function tidyPhotos() {
  const { all, wrong } = await db.checkEntries();
  if (wrong) await load();
  await sweep(new Set([...[...all, ...entries, ...(await goneEntries()).map((x) => x.entry)].flatMap((e) => e.photos ?? []), ...trips.map(ownCover).filter(Boolean), ...draftPhotos.list, ...(keptEdit()?.photos ?? [])].map((p) => p.id)));
}

// 手元で直しているときは古いファイルが出ないよう登録しない（試すときは ?sw を付ける）
const local = ["localhost", "127.0.0.1"].includes(location.hostname);
if ("serviceWorker" in navigator && (!local || location.search.includes("sw"))) {
  // 裏で新しい版の用意ができたら、押すまで消えない知らせを出す
  if (navigator.serviceWorker.controller) navigator.serviceWorker.addEventListener("controllerchange", showUpdate);
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(console.error);
  setInterval(() => { if (!document.hidden) checkUpdate(); }, 3600000);
}
