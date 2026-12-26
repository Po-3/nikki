import * as db from "./db.js";
import { hasSynced } from "./sync.js";
import { startSyncUi, renderSync } from "./syncui.js";
import { addPhoto, thumbImage, sweep, arrived } from "./photos.js";
import { toWords, matches, hitRanges } from "./search.js";
import { setIndex, findByName, spotsIn, mentions, visitDays, takeTags, tagAt, MIN_NAME } from "./spots.js";
import { makeZip, readZip } from "./zip.js";
import { WEEKDAYS, toKey, fromKey, todayKey, nowTime, addDays, weekStart, formatDate, dayNumber, isDateKey, isTime } from "./dates.js";

const $ = (id) => document.getElementById(id);
const DRAFT_KEY = "nikki-draft";
const DRAFT_PHOTOS_KEY = "nikki-draft-photos";

let entries = [];          // すべての日記 { id, date, time, text, photos: [{ id, w, h }], createdAt, updatedAt }
let trips = [];            // まとめ { id, title, start, end, updatedAt }。日記とは日付だけでつながる
let spots = [];            // 場所の名前（形は spots.js を参照）
let selected = todayKey(); // 表示している日
let lastToday = selected;
let loaded = false;        // 保存してある日記を読み終えたか
let monthShown = null;     // カレンダーに出している月の1日
let editingId = null;
let spotId = null;         // 開いている・直しているスポット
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

function dayButton(key, written, onPick) {
  const b = el("button", "day");
  b.type = "button";
  const has = written.has(key);
  b.classList.toggle("has", has);
  b.classList.toggle("today", key === todayKey());
  b.classList.toggle("on", key === selected);
  if (key === selected) b.setAttribute("aria-current", "date");
  const around = tripsOn(key);
  if (around.length) {
    b.classList.add("trip");
    b.classList.toggle("trip-start", !tripsOn(addDays(key, -1)).length);
    b.classList.toggle("trip-end", !tripsOn(addDays(key, 1)).length);
  }
  b.setAttribute("aria-label", [formatDate(key), has && "日記あり", ...around.map((t) => t.title)].filter(Boolean).join(" "));
  b.append(el("b", "", fromKey(key).getDate()), el("i"));
  b.addEventListener("click", () => onPick(key));
  return b;
}

const tripsOn = (key) => trips.filter((t) => t.start <= key && key <= t.end);
const writtenDays = () => new Set(entries.map((e) => e.date));

function renderWeeks() {
  const written = writtenDays();
  const start = weekStart(selected);
  $("track").replaceChildren(...[-7, 0, 7].map((offset) => {
    const week = el("div", "week");
    week.inert = offset !== 0;
    for (let i = 0; i < 7; i++) week.append(dayButton(addDays(start, offset + i), written, select));
    return week;
  }));
}

const inOrder = (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.createdAt - b.createdAt;

function tripChip(trip) {
  const chip = el("button", "chip");
  chip.type = "button";
  chip.append(el("span", "", trip.title), el("small", "", `${dayNumber(trip.start, selected)}日目`));
  chip.addEventListener("click", () => openTrip(trip.id));
  return chip;
}

function button(className, label, onClick) {
  const b = el("button", className);
  b.type = "button";
  if (label) b.setAttribute("aria-label", label);
  b.addEventListener("click", onClick);
  return b;
}

function entryRow(entry) {
  const row = el("div", "entry");
  row.dataset.id = entry.id;
  const time = button("time", `${entry.time} を直す`, () => openEditor(entry));
  time.textContent = entry.time;
  const body = el("div", "body");
  if (entry.text) {
    // 中にスポットのリンクが入るので、ここ自体はボタンにしない（キーボードでは時刻のボタンから直せる）
    const words = el("div", "words");
    words.addEventListener("click", () => { if (!String(getSelection())) openEditor(entry); });
    let at = 0;
    for (const { from, to, spot } of spotsIn(entry)) {
      const link = button("link", "", (e) => { e.stopPropagation(); openSpot(spot.id); });
      link.textContent = entry.text.slice(from, to);
      words.append(entry.text.slice(at, from), link);
      at = to;
    }
    words.append(entry.text.slice(at));
    body.append(words);
  }
  if (entry.photos.length) {
    row.classList.add("with-photos");
    const grid = el("div", "photos" + (entry.photos.length === 1 ? " one" : ""));
    grid.style.setProperty("--cols", entry.photos.length === 1 ? 1 : entry.photos.length % 3 && entry.photos.length < 5 ? 2 : 3);
    grid.append(...entry.photos.map((p, i) => {
      const b = button("", `写真${i + 1}を大きく見る`, () => openViewer(entry.photos, i));
      b.append(thumbImage(p));
      return b;
    }));
    body.append(grid);
  }
  row.append(time, body);
  return row;
}

/** 「1年前の今日」など、前の年の同じ日に日記があれば出す（近い年から3つまで） */
function pastChips() {
  const days = [...writtenDays()].filter((d) => d.slice(5) === selected.slice(5) && d < selected).sort().reverse();
  return days.slice(0, 3).map((d) => {
    const chip = button("chip past", "", () => select(d));
    const years = Number(selected.slice(0, 4)) - Number(d.slice(0, 4));
    chip.append(el("span", "", `${years}年前の${selected === todayKey() ? "今日" : "同じ日"}`),
      el("small", "", `日記${entries.filter((e) => e.date === d).length}件`));
    return chip;
  });
}

/* レイアウトと並び順。この端末での見え方なので、控えには入れない */
const LAYOUTS = { standard: "標準", chat: "チャット", card: "カード", heading: "日付の見出し", thread: "スレッド" };
const setting = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const keepSetting = (key, value) => { try { localStorage.setItem(key, value); } catch { /* 次に開いたとき標準に戻るだけ */ } };
let layout = setting("nikki-layout", "standard");
if (!Object.hasOwn(LAYOUTS, layout)) layout = "standard";
let newestFirst = setting("nikki-order", "old") === "new";

function wearLayout(box, name) {
  for (const n of Object.keys(LAYOUTS)) box.classList.toggle(`lay-${n}`, n === name);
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
    if (name === "chat") head.append(el("b", "", (today ? "今日・" : "") + formatDate(key)));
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
  const chips = [...tripsOn(selected).map(tripChip), ...pastChips()];
  const list = entries.filter((e) => e.date === selected).sort(inOrder);
  if (newestFirst) list.reverse();
  if (!list.length) {
    const message = selected === todayKey() ? "今日はまだ何も書いていません。\nひとことだけでも、どうぞ。" : "この日の日記はありません。";
    const empty = el("p", "empty", message);
    empty.style.whiteSpace = "pre-line";
    $("timeline").replaceChildren(...chips, empty);
    if (loaded && !entries.length && !trips.length && !spots.length) {
      const login = button("text", "", openSync);
      login.textContent = "ログインして引き継ぐ";
      const move = button("text", "", () => $("import-file").click());
      move.textContent = "控えのZIPから引き継ぐ";
      $("timeline").append(login, move);
    }
    return;
  }
  $("timeline").replaceChildren(...chips, dayBlock(layout, selected, list.map((e) => {
    const row = entryRow(e);
    row.classList.toggle("new", e.id === addedId);
    return row;
  })));
  if (addedId) $("timeline").querySelector(".new")?.scrollIntoView({ block: "nearest" });
}

function render(addedId) {
  const today = selected === todayKey();
  // 今年でなければ、年は小さく上に添える（狭い画面でも日付が欠けないように）
  const [, year, day] = formatDate(selected).match(/^(\d+年)?(.+)$/);
  $("date").replaceChildren(...(year ? [el("small", "", year)] : []), day);
  $("go-today").hidden = today;
  // ほかの日を見ているときは、その日に書くことが分かるようにする
  $("draft").placeholder = today ? "いま、どんな感じ？" : `${fromKey(selected).getMonth() + 1}月${fromKey(selected).getDate()}日に書く`;
  renderWeeks();
  renderTimeline(addedId);
}

/** 開いているまとめの画面も含めて描き直す */
function refresh() {
  render();
  if ($("trips").open) renderUnits();
  if ($("trip").open) renderTrip();
  if ($("spot").open) renderSpot();
  if ($("search").open) renderSearch();
  renderBackupState();
}

function select(key) {
  selected = key;
  render();
  $("timeline").scrollTop = 0;
}

let toastTimer;
let toastShown = false;

// 画面（dialog）が開いている間は、その外にあるボタンは押せない。いちばん手前の画面の中へ移してから出す
function hostToast() {
  const box = $("toast");
  if (box.matches(":popover-open")) box.hidePopover();
  ([...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body).append(box);
  box.showPopover();
}

function hideToast() {
  toastShown = false;
  clearTimeout(toastTimer);
  if ($("toast").matches(":popover-open")) $("toast").hidePopover();
}

function toast(message, action, onAction) {
  const button = $("toast").querySelector("button");
  $("toast").querySelector("span").textContent = message;
  button.hidden = !action;
  button.textContent = action ?? "";
  button.onclick = () => { hideToast(); onAction?.(); };
  toastShown = true;
  hostToast();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 7000 : 3500);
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

let photoTarget = null;
let addingPhotos = 0;

function pickPhotos(tray) {
  photoTarget = tray;
  $("photo-file").click();
}

$("photo-file").addEventListener("change", (e) => {
  const files = [...e.target.files];
  e.target.value = "";
  if (files.length && photoTarget) addPhotosTo(photoTarget, files);
});

async function addPhotosTo(tray, files) {
  addingPhotos++;
  fitDraft();
  let unreadable = 0;
  for (const file of files) {
    try {
      const photo = await addPhoto(file);
      tray.set([...tray.list, photo]);
    } catch (err) {
      if (err.name === "UnreadablePhoto") { unreadable++; continue; }
      saveFailed(err);
      break;
    }
  }
  addingPhotos--;
  fitDraft();
  if (unreadable) toast(`${unreadable}枚は、この端末では読み込めない形式でした。`);
}

let viewerUrls = [];
async function openViewer(photos, index) {
  const track = $("viewer-track");
  const images = photos.map((_, i) => { const img = el("img"); img.alt = `写真${i + 1}`; return img; });
  track.replaceChildren(...images);
  $("viewer").showModal();
  track.scrollLeft = track.clientWidth * index;
  const urls = viewerUrls = [];
  // 押した写真から先に読み込む
  const order = photos.map((_, i) => i).sort((a, b) => Math.abs(a - index) - Math.abs(b - index));
  for (const i of order) {
    const photo = await db.get("photos", photos[i].id).catch(console.error);
    if (urls !== viewerUrls) return;
    if (!photo) continue;
    const url = URL.createObjectURL(photo.full);
    urls.push(url);
    images[i].src = url;
  }
}
$("viewer").addEventListener("close", () => {
  viewerUrls.forEach((u) => URL.revokeObjectURL(u));
  viewerUrls = [];
  $("viewer-track").replaceChildren();
});

/* ---------- 書く ---------- */

const draftPhotos = photoTray($("draft-photos"), () => { fitDraft(); keepDraft(); });

function fitDraft() {
  const t = $("draft");
  t.style.height = "auto";
  t.style.height = t.scrollHeight + "px";
  $("send").disabled = addingPhotos > 0 || (!t.value.trim() && !draftPhotos.list.length);
}

// 写真を選んでいる間などに Android がアプリを終わらせても、書きかけが残るようにする
function keepDraft() {
  try {
    localStorage.setItem(DRAFT_KEY, $("draft").value);
    localStorage.setItem(DRAFT_PHOTOS_KEY, JSON.stringify(draftPhotos.list));
  } catch { /* 下書きは残せなくても書ける */ }
}

$("draft").addEventListener("input", () => { fitDraft(); keepDraft(); });

$("draft").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.isComposing) $("composer").requestSubmit();
});

// ボタンを押してもキーボードを閉じない
$("send").addEventListener("pointerdown", (e) => e.preventDefault());
$("add-photo").addEventListener("click", () => pickPhotos(draftPhotos));

let sending = false;
$("composer").addEventListener("submit", async (e) => {
  e.preventDefault();
  const raw = $("draft").value;
  const text = raw.trim();
  const photos = draftPhotos.list;
  if ((!text && !photos.length) || sending || addingPhotos) return;
  sending = true;
  const now = Date.now();
  const tagged = takeTags(text);
  const added = tagged.names.map(newSpot);
  const entry = { id: newId(), date: selected, time: nowTime(), text: tagged.text, photos, createdAt: now, updatedAt: now };
  const ok = await attempt(() => db.putAll({ entries: [entry], spots: added }));
  sending = false;
  if (!ok) return;
  entries.push(entry);
  if ($("draft").value === raw) $("draft").value = "";
  draftPhotos.set(draftPhotos.list.filter((p) => !photos.includes(p)));
  addSpots(added);
  render(entry.id);
  announceSpots(entry, added);
  navigator.storage?.persist?.().catch(() => {});
});

/* ---------- 直す・消す ---------- */

const editPhotos = photoTray($("edit-photos"), () => {});
let editFinished = true; // 保存か削除で閉じたか

const editState = () => JSON.stringify([$("edit-date").value, $("edit-time").value, $("edit-text").value, editPhotos.list.map((p) => p.id)]);
let editBefore = "";
let editing = null; // 直している日記の、開いたときの内容。直している間にほかの端末で消されても、保存できるように

function openEditor(entry) {
  editingId = entry.id;
  editing = entry;
  $("edit-date").value = entry.date;
  $("edit-time").value = entry.time;
  $("edit-text").value = entry.text;
  editPhotos.set(entry.photos);
  editBefore = editState();
  editFinished = false;
  $("editor").showModal();
}

$("edit-add-photo").addEventListener("click", () => pickPhotos(editPhotos));

$("edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (addingPhotos) return toast("写真を読み込んでいます。少し待ってください。");
  const now = entries.find((x) => x.id === editingId);
  const before = now ?? editing;
  const text = $("edit-text").value.trim();
  const photos = editPhotos.list;
  if (!text && !photos.length) return toast("中身が空です。消すときは「削除」を押してください。");
  const tagged = takeTags(text);
  const added = tagged.names.map(newSpot);
  const updated = { ...before, date: $("edit-date").value, time: $("edit-time").value.slice(0, 5), text: tagged.text, photos, updatedAt: now ? stamp(now) : revived(before).updatedAt };
  if (!(await attempt(() => db.putAll({ entries: [updated], spots: added })))) return;
  entries = merge(entries, [updated]);
  editFinished = true;
  $("editor").close();
  addSpots(added);
  if (!document.querySelector("dialog[open]")) selected = updated.date;
  refresh();
  if (added.length) announceSpots(updated, added);
});

$("edit-delete").addEventListener("click", async () => {
  const entry = entries.find((x) => x.id === editingId);
  if (!entry || !(await attempt(() => db.remove("entries", entry.id)))) return;
  entries = entries.filter((x) => x.id !== entry.id);
  editFinished = true;
  $("editor").close();
  refresh();
  toast("削除しました", "元に戻す", async () => {
    const back = revived(entry);
    if (!(await attempt(() => db.put("entries", back)))) return;
    entries = merge(entries, [back]);
    refresh();
  });
});

$("edit-cancel").addEventListener("click", () => $("editor").close());

// Android の「戻る」でうっかり閉じても、直しかけの内容に戻れるようにする
$("editor").addEventListener("close", () => {
  if (editFinished || editState() === editBefore) return;
  toast("保存せずに閉じました", "編集に戻る", () => $("editor").showModal());
});

/* ---------- 月のカレンダー ---------- */

let pickingMonth = false; // 日ではなく、月を選ぶ画面にしているか

/** 1年分の月。日記の件数を見ながら、離れた月へすぐ飛べるようにする */
function renderYear(y) {
  $("month-title").textContent = `${y}年`;
  $("month-grid").replaceChildren(...Array.from({ length: 12 }, (_, m) => {
    const n = entries.filter((e) => e.date.startsWith(`${y}-${String(m + 1).padStart(2, "0")}`)).length;
    const b = button(n ? "" : "none", "", () => { monthShown = new Date(y, m, 1); pickingMonth = false; renderMonth(); });
    b.append(`${m + 1}月`, el("small", "", n ? `${n}件` : "—"));
    if (m === monthShown.getMonth()) b.setAttribute("aria-current", "date");
    return b;
  }));
}

function renderMonth() {
  const y = monthShown.getFullYear();
  const m = monthShown.getMonth();
  $("month").classList.toggle("picking", pickingMonth);
  $("month-grid").classList.toggle("months", pickingMonth);
  $("month-weekdays").hidden = pickingMonth;
  $("prev-month").setAttribute("aria-label", pickingMonth ? "前の年" : "前の月");
  $("next-month").setAttribute("aria-label", pickingMonth ? "次の年" : "次の月");
  if (pickingMonth) return renderYear(y);
  $("month-title").textContent = `${y}年${m + 1}月`;
  const written = writtenDays();
  const cells = Array.from({ length: monthShown.getDay() }, () => el("span"));
  const last = new Date(y, m + 1, 0).getDate();
  for (let d = 1; d <= last; d++) {
    cells.push(dayButton(toKey(new Date(y, m, d)), written, (key) => { $("month").close(); select(key); }));
  }
  $("month-grid").replaceChildren(...cells);
}

function moveMonth(n) {
  if (pickingMonth) n *= 12;
  monthShown = new Date(monthShown.getFullYear(), monthShown.getMonth() + n, 1);
  renderMonth();
}

$("open-month").addEventListener("click", () => {
  const d = fromKey(selected);
  monthShown = new Date(d.getFullYear(), d.getMonth(), 1);
  pickingMonth = false;
  renderMonth();
  $("month").showModal();
});
$("month-title").addEventListener("click", () => { pickingMonth = !pickingMonth; renderMonth(); });
$("month-today").addEventListener("click", () => { $("month").close(); select(todayKey()); });
$("prev-month").addEventListener("click", () => moveMonth(-1));
$("next-month").addEventListener("click", () => moveMonth(1));
$("go-today").addEventListener("click", () => select(todayKey()));

// 外側を押したら閉じる。直している途中の画面は、書いたものが消えないよう閉じない
$("month").addEventListener("click", (e) => { if (e.target === $("month") && e.clientY < $("month").getBoundingClientRect().top) $("month").close(); });

/* ---------- まとめ（旅など、名前を付けた期間） ---------- */

const rangeText = (t) => {
  const days = dayNumber(t.start, t.end);
  return days === 1 ? formatDate(t.start) : `${formatDate(t.start)}〜${formatDate(t.end)}・${days}日間`;
};
const entriesIn = (t) => entries.filter((e) => t.start <= e.date && e.date <= t.end).sort(inOrder);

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
  const words = unitWords();
  const nTrips = renderTrips();
  const nSpots = renderSpots();
  // もう片方にだけ当たったときも気づけるように、件数を出す
  $("tab-trips").textContent = words.length ? `まとめ ${nTrips}件` : "まとめ";
  $("tab-spots").textContent = words.length ? `スポット ${nSpots}件` : "スポット";
  $("new-trip").hidden = words.length > 0;
}

function renderTrips() {
  const words = unitWords();
  const list = trips
    .map((t) => ({ t, found: words.length ? searchUnit([t.title], entriesIn(t), words) : undefined }))
    .filter((x) => x.found !== null)
    .sort((a, b) => namedFirst(a, b) || b.t.start.localeCompare(a.t.start));
  $("trip-list").replaceChildren(...(list.length ? list.map(({ t, found }) => {
    const row = el("button", "trip-row", t.title);
    row.type = "button";
    row.append(el("small", "", `${rangeText(t)}・日記${entriesIn(t).length}件`));
    if (found?.hits.length) row.append(hitNote(found));
    row.addEventListener("click", () => { openTrip(t.id); showHits($("trip-days"), words); });
    return row;
  }) : [el("p", "", words.length ? "当てはまるまとめはありません。" : "旅行や行事に名前を付けて、その間の日記をまとめて読めます。")]));
  return list.length;
}

function goToDay(key) {
  for (const d of document.querySelectorAll("dialog[open]")) d.close();
  select(key);
}

function renderTrip() {
  const trip = trips.find((t) => t.id === tripId);
  if (!trip) return $("trip").close();
  $("trip-title").textContent = trip.title;
  $("trip-range").textContent = rangeText(trip);
  // 立ち寄ったスポットを、訪れた順に
  const visited = new Set(entriesIn(trip).flatMap((e) => spotsIn(e).map((x) => x.spot).filter((s) => !s.excluded.includes(e.id))));
  $("trip-spots").replaceChildren(...[...visited].map((s) => {
    const b = button("", "", () => openSpot(s.id));
    b.textContent = s.name;
    return b;
  }));
  const nodes = [];
  let day;
  for (const e of entriesIn(trip)) {
    if (e.date !== day) {
      day = e.date;
      const heading = el("button", "trip-day", `${dayNumber(trip.start, day)}日目`);
      heading.type = "button";
      heading.append(el("small", "", formatDate(day)));
      heading.addEventListener("click", () => goToDay(e.date));
      nodes.push(heading);
    }
    nodes.push(entryRow(e));
  }
  $("trip-days").replaceChildren(...(nodes.length ? nodes : [el("p", "", "この期間の日記はまだありません。")]));
}

function openTrip(id) {
  tripId = id;
  renderTrip();
  $("trip").showModal();
  $("trip").scrollTop = 0;
}

function openTripEditor(trip) {
  tripId = trip?.id ?? null;
  $("trip-name").value = trip?.title ?? "";
  $("trip-start").value = trip?.start ?? selected;
  $("trip-end").value = trip?.end ?? selected;
  $("trip-delete").hidden = !trip;
  $("trip-editor").showModal();
}

$("open-trips").addEventListener("click", () => { $("unit-query").value = ""; renderUnits(); $("trips").showModal(); });
$("unit-query").addEventListener("input", renderUnits);
$("unit-query").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) $("unit-query").blur(); });
$("new-trip").addEventListener("click", () => openTripEditor(null));
$("trip-edit").addEventListener("click", () => openTripEditor(trips.find((t) => t.id === tripId)));

$("trip-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("trip-name").value.trim();
  const start = $("trip-start").value;
  const end = $("trip-end").value;
  if (!title) return toast("名前を入れてください。");
  if (end < start) return toast("「おわり」が「はじまり」より前になっています。");
  const isNew = tripId === null;
  const trip = { id: tripId ?? newId(), title, start, end, updatedAt: stamp(trips.find((t) => t.id === tripId)) };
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

/* ---------- スポット ---------- */

const newSpot = (name) => ({ id: newId(), name, aliases: [], excluded: [], updatedAt: Date.now() });

function setSpots(next) {
  spots = next;
  setIndex(spots);
}
const addSpots = (added) => { if (added.length) setSpots([...spots, ...added]); };

/** 書いたあとに、登録したことや何回目かを知らせる */
function announceSpots(entry, added) {
  if (added.length) {
    toast(`「${added.map((s) => s.name).join("」「")}」をスポットに登録しました`, "名前を直す", () => openSpotEditor(added[0].id));
    return;
  }
  const spot = spotsIn(entry)[0]?.spot;
  if (!spot || entry.date > todayKey()) return;
  const days = visitDays(spot, entries, todayKey());
  if (days.length > 1 && days[0] === entry.date) toast(`${spot.name}は${days.length}回目。前回は${formatDate(days[1])}`, "見る", () => openSpot(spot.id));
}

/** 「@」を打っている間、登録済みの名前と「登録」を出す */
function suggestSpots(area, box) {
  const update = () => {
    const tag = document.activeElement === area && tagAt(area.value, area.selectionStart);
    if (!tag) { box.hidden = true; return; }
    const query = tag.query.trim();
    const words = toWords(query);
    const today = todayKey();
    const choose = (name) => {
      area.setRangeText(name, tag.start, area.selectionStart, "end");
      area.dispatchEvent(new Event("input"));
      area.focus();
    };
    const items = spots
      .filter((s) => !words.length || [s.name, ...s.aliases].some((n) => matches(n, words)))
      .map((s) => ({ s, last: visitDays(s, entries, today)[0] ?? "" }))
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
    for (const b of items) b.addEventListener("pointerdown", (e) => e.preventDefault()); // キーボードを閉じない
    box.replaceChildren(...(items.length ? items : [el("small", "", "場所の名前を続けて書いてください")]));
    box.hidden = false;
  };
  for (const type of ["input", "keyup", "click", "focus"]) area.addEventListener(type, update);
  area.addEventListener("blur", () => setTimeout(update, 200));
}
suggestSpots($("draft"), $("draft-spots"));
suggestSpots($("edit-text"), $("edit-spots"));

$("add-spot").addEventListener("pointerdown", (e) => e.preventDefault());
$("add-spot").addEventListener("click", () => {
  const area = $("draft");
  area.focus();
  if (tagAt(area.value, area.selectionStart)?.query === "") return;
  const before = area.value.slice(0, area.selectionStart);
  // 英数字の直後だとメールアドレスと見分けられないので、間を空ける
  area.setRangeText((/[A-Za-z0-9._+-]$/.test(before) ? " " : "") + "@", area.selectionStart, area.selectionEnd, "end");
  area.dispatchEvent(new Event("input"));
});

let spotSort = "recent";
function renderSpots() {
  const today = todayKey();
  const words = unitWords();
  const candidates = words.length ? entries.filter((e) => hasAny(e.text, words)).sort(inOrder) : [];
  const list = spots
    .map((s) => ({ s, found: words.length ? searchUnit([s.name, ...s.aliases], candidates.filter((e) => mentions(e, s)), words) : undefined }))
    .filter((x) => x.found !== null)
    .map((x) => ({ ...x, days: visitDays(x.s, entries, today) }));
  const recent = (a, b) => (b.days[0] ?? "").localeCompare(a.days[0] ?? "") || a.s.name.localeCompare(b.s.name, "ja");
  const order = spotSort === "recent" ? recent : (a, b) => b.days.length - a.days.length || recent(a, b);
  list.sort((a, b) => namedFirst(a, b) || order(a, b));
  $("sort-recent").setAttribute("aria-pressed", spotSort === "recent");
  $("sort-count").setAttribute("aria-pressed", spotSort === "count");
  $("spot-list").replaceChildren(...(list.length ? list.map(({ s, days, found }) => {
    const row = button("trip-row spot", "", () => { openSpot(s.id); showHits($("spot-days"), words); });
    const box = el("div", "", s.name);
    box.append(el("small", "", days.length ? `前回 ${formatDate(days[0])}` : "まだ訪れていません"));
    if (found?.hits.length && !found.named) box.append(hitNote(found));
    row.append(box, el("b", "", `${days.length}回`));
    return row;
  }) : [el("p", "", words.length ? "当てはまるスポットはありません。" : "日記に「@箱根湯本駅」のように書くと、その場所が登録されます。")]));
  return list.length;
}

const shortDate = (key) => formatDate(key).replace(/\(.\)$/, "");

function renderSpot() {
  const spot = spots.find((s) => s.id === spotId);
  if (!spot) return $("spot").close();
  const today = todayKey();
  const days = visitDays(spot, entries, today);
  $("spot-title").textContent = spot.name;
  const fact = (label, value, note) => {
    const box = el("div");
    const dd = el("dd", "", value);
    if (note) dd.append(el("small", "", note));
    box.append(el("dt", "", label), dd);
    return box;
  };
  const ago = days.length ? dayNumber(days[0], today) - 1 : 0;
  $("spot-facts").replaceChildren(
    fact("訪れた回数", `${days.length}回`),
    fact("はじめて", days.length ? shortDate(days.at(-1)) : "—"),
    fact("前回", days.length ? shortDate(days[0]) : "—", days.length ? (ago ? `${ago}日前` : "今日") : ""));
  const nodes = [];
  let day;
  const list = entries.filter((e) => mentions(e, spot)).sort((a, b) => b.date.localeCompare(a.date) || inOrder(a, b));
  for (const e of list) {
    if (e.date !== day) {
      day = e.date;
      const heading = button("trip-day", "", () => goToDay(e.date));
      heading.textContent = formatDate(day);
      const nth = days.length - days.indexOf(day);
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
      nodes.push(toggle);
    }
  }
  $("spot-days").replaceChildren(...(nodes.length ? nodes : [el("p", "", "この場所が出てくる日記はまだありません。")]));
}

async function updateSpot(spot) {
  const next = { ...spot, updatedAt: stamp(spot) };
  if (!(await attempt(() => db.put("spots", next)))) return false;
  setSpots(spots.map((s) => (s.id === next.id ? next : s)));
  refresh();
  return true;
}

function openSpot(id) {
  spotId = id;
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
  const taken = [name, ...aliases].map(findByName).find((s) => s && s.id !== spot.id);
  if (taken) return toast(`その名前は「${taken.name}」で使われています。`);
  // 名前を変えたことで、つながっていた日記が外れてしまうなら、前の名前も呼び方として残す
  if (name !== spot.name && !aliases.includes(spot.name)) {
    const words = [name, ...aliases].map((n) => toWords(n));
    if (entries.some((x) => mentions(x, spot) && !words.some((w) => matches(x.text, w)))) aliases.push(spot.name);
  }
  if (await updateSpot({ ...spot, name, aliases })) $("spot-editor").close();
});

$("spot-delete").addEventListener("click", async () => {
  const spot = spots.find((s) => s.id === spotId);
  if (!spot || !(await attempt(() => db.remove("spots", spot.id)))) return;
  setSpots(spots.filter((s) => s.id !== spot.id));
  $("spot-editor").close();
  if ($("spot").open) $("spot").close();
  refresh();
  toast("スポットを削除しました。日記は残っています。", "元に戻す", async () => {
    const back = revived(spot);
    if (!(await attempt(() => db.put("spots", back)))) return;
    setSpots(merge(spots, [back]));
    refresh();
  });
});

$("sort-recent").addEventListener("click", () => { spotSort = "recent"; renderSpots(); });
$("sort-count").addEventListener("click", () => { spotSort = "count"; renderSpots(); });
for (const which of ["trips", "spots"]) {
  $(`tab-${which}`).addEventListener("click", () => {
    for (const w of ["trips", "spots"]) {
      $(`${w}-panel`).hidden = w !== which;
      $(`tab-${w}`).setAttribute("aria-pressed", w === which);
    }
  });
}

/* ---------- 検索 ---------- */

const MAX_RESULTS = 200;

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

function renderSearch() {
  const words = toWords($("query").value);
  if (!words.length) {
    $("search-count").textContent = "";
    $("results").replaceChildren();
    return;
  }
  const foundTrips = trips.filter((t) => matches(t.title, words)).sort((a, b) => b.start.localeCompare(a.start));
  const found = entries.filter((e) => matches(e.text, words)).sort((a, b) => inOrder(b, a));
  const foundSpots = spots.filter((s) => [s.name, ...s.aliases].some((n) => matches(n, words)));
  const total = foundTrips.length + foundSpots.length + found.length;
  $("search-count").textContent = !total ? "見つかりませんでした。"
    : found.length > MAX_RESULTS ? `${total}件（日記は新しい${MAX_RESULTS}件を表示）` : `${total}件`;
  // labels: [種類, 文字]。種類は diary / trip / in-trip / spot
  const row = (labels, note, text, onClick) => {
    const b = button("result", "", onClick);
    const box = el("div");
    const head = el("small");
    head.append(...labels.map(([kind, label]) => el("span", `tag ${kind}`, label)), el("span", "", note));
    box.append(head, marked(text, words));
    b.append(box);
    return b;
  };
  $("results").replaceChildren(
    ...foundTrips.map((t) => row([["trip", "まとめ"]], rangeText(t), t.title, () => openTrip(t.id))),
    ...foundSpots.map((s) => row([["spot", "スポット"]], `${visitDays(s, entries, todayKey()).length}回`, s.name, () => openSpot(s.id))),
    ...found.slice(0, MAX_RESULTS).map((e) => {
      // まとめの期間に入っている日記には、そのまとめの名前を付ける
      const inTrips = tripsOn(e.date).map((t) => ["in-trip", t.title]);
      const b = row(inTrips.length ? inTrips : [["diary", "日記"]], `${formatDate(e.date)} ${e.time}`, e.text, () => goToEntry(e));
      if (e.photos.length) b.append(thumbImage(e.photos[0]));
      return b;
    }));
}

function goToEntry(entry) {
  goToDay(entry.date);
  const row = [...$("timeline").querySelectorAll(".entry")].find((r) => r.dataset.id === entry.id);
  row?.scrollIntoView({ block: "center" });
  row?.classList.add("found");
}

$("open-search").addEventListener("click", () => {
  renderSearch(); // 前に探したことばは残しておく
  $("search").showModal();
  $("query").focus();
  $("query").select();
});
$("query").addEventListener("input", renderSearch);
$("search-form").addEventListener("submit", (e) => { e.preventDefault(); $("query").blur(); });

/* ---------- 週を左右にめくる ---------- */

(() => {
  const area = $("weeks");
  const track = $("track");
  let startX = null, startY = 0, dx = 0, dragging = false, busy = false;

  const settle = (dir) => {
    busy = true;
    track.style.transition = "transform .22s ease-out";
    track.style.transform = `translateX(${(-1 - dir) * 100 / 3}%)`;
    setTimeout(() => {
      track.style.transition = track.style.transform = "";
      busy = false;
      if (dir) select(addDays(selected, dir * 7));
    }, 230);
  };

  area.addEventListener("pointerdown", (e) => {
    if (busy || !e.isPrimary) return;
    startX = e.clientX; startY = e.clientY; dx = 0; dragging = false;
  });
  area.addEventListener("pointermove", (e) => {
    if (startX === null) return;
    dx = e.clientX - startX;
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
  area.addEventListener("click", (e) => { if (dragging) { e.stopPropagation(); dragging = false; } }, true);
})();

/* ---------- 見た目 ---------- */

function applyLayout() {
  for (const id of ["timeline", "trip-days", "spot-days"]) wearLayout($(id), layout);
  for (const b of $("layouts").querySelectorAll(".layout > button")) b.setAttribute("aria-pressed", b.dataset.layout === layout);
  $("order-old").setAttribute("aria-pressed", !newestFirst);
  $("order-new").setAttribute("aria-pressed", newestFirst);
  $("look-brief").textContent = `${LAYOUTS[layout]}・${newestFirst ? "新しい順に" : "朝から順に"}`;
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
for (const which of ["old", "new"]) {
  $(`order-${which}`).addEventListener("click", () => { newestFirst = which === "new"; keepSetting("nikki-order", which); applyLayout(); });
}
$("open-settings").addEventListener("click", () => $("settings").showModal());
$("open-look").addEventListener("click", () => $("look-page").showModal());
$("open-backup").addEventListener("click", () => $("backup-page").showModal());
$("open-sync").addEventListener("click", openSync);

/* ---------- 控え（日記と写真を1つの ZIP にする） ---------- */

const BACKUP_KEY = "nikki-last-backup";
const countText = (e, t, s) => `日記${e.length}件・写真${e.reduce((n, x) => n + x.photos.length, 0)}枚・まとめ${t.length}件・スポット${s.length}件`;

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

const photoName = (entry, photo) => `${entry.date}_${entry.time.replace(":", "")}_${photo.id}.jpg`;

$("export").addEventListener("click", async () => {
  if (!entries.length && !trips.length) return toast("まだ日記がありません。");
  $("export").disabled = true;
  try {
    const json = JSON.stringify({ app: "nikki", format: 1, exportedAt: new Date().toISOString(), entries, trips, spots, look: { layout, newestFirst } }, null, 2);
    const files = [{ name: "nikki.json", blob: new Blob([json]) }];
    let missing = 0;
    for (const entry of entries) {
      for (const p of entry.photos) {
        const photo = await db.get("photos", p.id);
        if (!photo) { missing++; continue; }
        files.push({ name: "photos/" + photoName(entry, p), blob: photo.full }, { name: "thumbs/" + photoName(entry, p), blob: photo.thumb });
      }
    }
    const file = new File([await makeZip(files)], `nikki_${todayKey()}.zip`, { type: "application/zip" });
    if (!(await handOver(file))) return;
    keepSetting(BACKUP_KEY, todayKey());
    renderBackupState();
    toast(missing ? `書き出しましたが、写真${missing}枚が見つからず入れられませんでした。` : `${countText(entries, trips, spots)}を書き出しました`);
  } catch (err) {
    console.error(err);
    toast("控えを作れませんでした。");
  } finally {
    $("export").disabled = false;
  }
});

/** 渡せたら true、共有の画面で取りやめたら false */
async function handOver(file) {
  // iPhone はホーム画面から開くとダウンロードが効かないことがあるので、共有の画面を使う。Android はダウンロード
  if (/iPhone|iPad/.test(navigator.userAgent) && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (err) {
      if (err.name === "AbortError") return false;
    }
  }
  const a = el("a");
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}

const isPhoto = (p) => p && /^\d+-\w+$/.test(p.id) && p.w > 0 && p.h > 0;
const isEntry = (x) => x && typeof x.id === "string" && x.id && isDateKey(x.date) && isTime(x.time) &&
  typeof x.text === "string" && Array.isArray(x.photos) && x.photos.every(isPhoto) && (x.text || x.photos.length) &&
  Number.isFinite(x.createdAt) && Number.isFinite(x.updatedAt);
const isTrip = (x) => x && typeof x.id === "string" && x.id && typeof x.title === "string" && x.title &&
  isDateKey(x.start) && isDateKey(x.end) && x.start <= x.end && Number.isFinite(x.updatedAt);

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
  let zip, newEntries, newTrips, newSpots, look;
  try {
    zip = await readZip(file);
    const data = JSON.parse(new TextDecoder().decode(await zip.get("nikki.json")()));
    if (data.app !== "nikki" || !data.entries.every(isEntry) || !data.trips.every(isTrip) || !data.spots.every(isSpot)) throw new Error("not a nikki backup");
    look = data.look;
    newEntries = newerThan(entries, data.entries)
      .map(({ id, date, time, text, photos, createdAt, updatedAt }) => ({ id, date, time, text, photos: photos.map(({ id, w, h }) => ({ id, w, h })), createdAt, updatedAt }));
    newTrips = newerThan(trips, data.trips).map(({ id, title, start, end, updatedAt }) => ({ id, title, start, end, updatedAt }));
    // 別の端末で同じ名前を登録していたら、今あるほうを使う
    newSpots = newerThan(spots, data.spots)
      .filter((x) => { const s = findByName(x.name); return !s || s.id === x.id; })
      .map(({ id, name, aliases, excluded, updatedAt }) => ({ id, name, aliases, excluded, updatedAt }));
  } catch (err) {
    console.error(err);
    return toast("このファイルは、にっきの控えとして読めませんでした。");
  }
  if (!newEntries.length && !newTrips.length && !newSpots.length) return toast("新しく読み込むものはありませんでした。");
  // 同期したあとの端末に無いものは、消したものかもしれない。控えから戻すときは「いま戻した」ことにして、消した知らせに負けないようにする
  if (hasSynced()) {
    const back = (current, list) => { const known = new Set(current.map((x) => x.id)); return list.map((x) => (known.has(x.id) ? x : revived(x))); };
    [newEntries, newTrips, newSpots] = [back(entries, newEntries), back(trips, newTrips), back(spots, newSpots)];
  }
  $("import").disabled = true;
  let missing = 0;
  const ok = await attempt(async () => {
    const have = new Set(await db.getKeys("photos"));
    for (const entry of newEntries) {
      for (const p of entry.photos) {
        if (have.has(p.id)) continue;
        const full = zip.get("photos/" + photoName(entry, p));
        const thumb = zip.get("thumbs/" + photoName(entry, p));
        if (!full || !thumb) { missing++; continue; }
        const jpeg = async (read) => new Blob([await read()], { type: "image/jpeg" });
        await db.put("photos", { id: p.id, full: await jpeg(full), thumb: await jpeg(thumb) });
      }
    }
    await db.putAll({ entries: newEntries, trips: newTrips, spots: newSpots });
  });
  $("import").disabled = false;
  if (!ok) return;
  entries = merge(entries, newEntries);
  trips = merge(trips, newTrips);
  setSpots(merge(spots, newSpots));
  if (fresh && look && Object.hasOwn(LAYOUTS, look.layout)) {
    layout = look.layout;
    newestFirst = look.newestFirst === true;
    keepSetting("nikki-layout", layout);
    keepSetting("nikki-order", newestFirst ? "new" : "old");
    applyLayout();
  }
  refresh();
  navigator.storage?.persist?.().catch(() => {});
  toast(`${countText(newEntries, newTrips, newSpots)}を読み込みました` + (missing ? `（写真${missing}枚は控えに入っていませんでした）` : ""));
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
    fitDraft();
    keepDraft();
  }
  if (images.length) await addPhotosTo(draftPhotos, images);
}

/* ---------- キーボードと画面の高さ（iPhone） ---------- */

function fitViewport() {
  const vv = window.visualViewport;
  if (!vv || vv.scale > 1.01) return;
  const root = document.documentElement;
  const kb = Math.max(0, innerHeight - vv.height - vv.offsetTop);
  root.style.setProperty("--top", `${vv.offsetTop}px`);
  root.style.setProperty("--height", `${vv.height}px`);
  root.style.setProperty("--kb", `${kb}px`);
  root.classList.toggle("kb", innerHeight - vv.height > 80);
}
window.visualViewport?.addEventListener("resize", fitViewport);
window.visualViewport?.addEventListener("scroll", fitViewport);

/* ---------- 起動 ---------- */

async function load() {
  try {
    const [e, t, s] = await Promise.all(["entries", "trips", "spots"].map(db.getAll));
    entries = e.map((x) => ({ photos: [], ...x }));
    trips = t;
    setSpots(s);
    loaded = true;
    refresh();
    return true;
  } catch (err) {
    console.error(err);
    toast("日記を読み込めませんでした。アプリを開き直してください。");
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  // 日付が変わってから開いたら、今日へ進める（ほかの日を見ていたときはそのまま）
  const today = todayKey();
  if (today !== lastToday && selected === lastToday) selected = today;
  lastToday = today;
  load();
});

document.querySelectorAll(".weekdays").forEach((row) => row.append(...WEEKDAYS.map((w) => el("span", "", w))));
$("version").textContent = `にっき ${self.APP_VERSION}`;
try {
  $("draft").value = localStorage.getItem(DRAFT_KEY) ?? "";
  draftPhotos.set(JSON.parse(localStorage.getItem(DRAFT_PHOTOS_KEY)) ?? []);
} catch { /* 下書きなし */ }
fitViewport();
fitDraft();
applyLayout();
render();
load().then(async (ok) => {
  if (!ok) return;
  await takeShared();
  await sweep(new Set([...entries.flatMap((e) => e.photos), ...draftPhotos.list].map((p) => p.id)));
  // 掃除が済んでから始める（同期で届いた写真を、使っていないものと間違えて消さないように）
  await startSyncUi(toast, { pulled: load, photo: arrived, open: openSync });
}).catch(console.error);

// 手元で直しているときは古いファイルが出ないよう登録しない（試すときは ?sw を付ける）
const local = ["localhost", "127.0.0.1"].includes(location.hostname);
if ("serviceWorker" in navigator && (!local || location.search.includes("sw"))) {
  navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }).catch(console.error);
}
