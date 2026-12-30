// クラウド同期。ログインして合言葉を入れた端末どうしで、日記・まとめ・スポット・写真をそろえる。
// - 端末の中（IndexedDB）が元。圏外でもそのまま使え、変えた分は控えておいて、つながったら送る
// - あとから変えたほうが勝つ。消したことも「消した」という中身で送る
// - 送る前に端末で暗号化する。クラウドから見えるのは、件数・大きさ・変えた時刻だけ
import * as db from "./db.js";
import * as box from "./crypto.js";
import * as drive from "./drive.js";
import * as gist from "./gist.js";
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { imageType, ownCover, sizeOf, usage, limitBytes, oldestSeen, forgetSeen, isFresh, fullRoom } from "./photos.js";

const AUTH_KEY = "nikki-auth"; // 同じアドレスで動く ikitai とは、ログインを分ける
const ACCOUNT_KEY = "nikki-account";
const TRACK_KEY = "nikki-sync-user";
const BUCKET = "nikki-photos";

/** phase: loading（確認中）/ off（ログインしていない）/ setup（合言葉を決める）/ locked（合言葉を入れる）/ on（同期中） */
export const state = { phase: "loading", email: "", running: false, okAt: 0, error: "", pending: 0, photosLeft: 0, photosMissing: 0, fullLost: 0, unreadable: 0, waiting: 0, lost: false, driveLost: false, moveLeft: 0 };
let hooks = { changed() {}, pulled() {}, photo() {} };
const set = (patch) => { Object.assign(state, patch); hooks.changed(); };

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* 次に開いたとき聞き直すだけ */ } };

let client = null;
let uid = "";
let keys = null;   // 暗号の鍵 { aes, mac }
let keyId = "";
let synced = false; // このログインで、一度は最後まで同期したか
export const hasSynced = () => synced;

/* ---------- 接続 ---------- */

let library;
const loadLibrary = () => library ??= new Promise((resolve, reject) => {
  const s = document.createElement("script");
  s.src = "./vendor/supabase.js";
  s.onload = resolve;
  s.onerror = () => { library = undefined; s.remove(); reject(new Error("network: library")); };
  document.head.append(s);
});

async function connect() {
  await loadLibrary();
  if (client) return client;
  client = self.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { storageKey: AUTH_KEY, detectSessionInUrl: false },
    global: { fetch: (url, init = {}) => fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(90000) }) },
  });
  const token = async () => (await client.auth.getSession()).data.session?.access_token ?? "";
  drive.use(token);
  gist.use(token);
  return client;
}

const isNetwork = (e) => navigator.onLine === false || e?.name === "AuthRetryableFetchError" ||
  /failed to fetch|network|load failed|timed? ?out|aborted/i.test(`${e?.name} ${e?.message}`);

function errorText(e) {
  const code = e?.code ?? "";
  const m = e?.message ?? String(e);
  if (e?.name === "QuotaExceededError") return "この端末の空きが足りません。";
  if (isNetwork(e)) return "通信できませんでした。つながったら、自動でやり直します。";
  if (code === "invalid_credentials") return "メールアドレスかパスワードが違います。";
  if (code === "otp_expired") return "このリンクは期限切れか、使用済みです。メールを送り直してください。";
  if (code === "otp_disabled" || code === "signup_disabled" || /signups? not allowed/i.test(m)) return "このメールアドレスは登録されていません。";
  if (code === "over_email_send_rate_limit" || /rate limit/i.test(m)) return "メールを続けて送れる数を超えました。時間をおいてお試しください。";
  if (code === "storageQuotaExceeded") return "Googleの空きが足りません。";
  if (/^drive/.test(m)) return "Googleドライブとうまくやりとりできませんでした。あとで自動でやり直します。";
  if (code === "42P01" || code === "PGRST205" || /bucket not found/i.test(m)) return "クラウド側の準備がまだです（nikki_sync.sql の実行が必要です）。";
  if (code === "42501" || /row-level security|permission denied/i.test(m)) return "クラウド側で、読み書きが許可されていません。";
  if (/quota|exceeded|too large/i.test(m)) return "クラウドの空きが足りないか、写真が大きすぎます。";
  return m;
}
/** 失敗したら画面に出せる言葉を、うまくいけば空文字を返す */
const say = async (work) => { try { return (await work()) ?? ""; } catch (e) { console.error(e); return errorText(e); } };
const must = ({ data, error }) => { if (error) throw error; return data; };

/* ---------- ログイン ---------- */

export const signIn = (email, password) => say(async () => {
  const c = await connect();
  await entered(must(await c.auth.signInWithPassword({ email: email.trim(), password })).user);
});

export const sendMail = (email) => say(async () => {
  const c = await connect();
  must(await c.auth.signInWithOtp({ email: email.trim(), options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } }));
});

/** メールのリンクを貼り付けてログインする（リンクを開くと、アプリではなくブラウザがログインしてしまうことがあるため） */
export const signInWithLink = (link) => say(async () => {
  let u;
  try {
    u = new URL(link.trim());
    const inner = u.searchParams.get("q") ?? u.searchParams.get("url"); // メールアプリがはさむ転送用のリンク
    if (inner && /^https?:/i.test(inner)) u = new URL(inner);
  } catch { return "メールのリンク全体をコピーして、貼り付けてください。"; }
  const token = u.searchParams.get("token") ?? u.searchParams.get("token_hash");
  if (!token) return "リンクにログインの情報が見つかりません。リンク全体をコピーしてください。";
  const c = await connect();
  await entered(must(await c.auth.verifyOtp({ token_hash: token, type: u.searchParams.get("type") ?? "magiclink" })).user);
});

export const setPassword = (password) => say(async () => {
  must(await (await connect()).auth.updateUser({ password, data: { has_password: true } }));
});

async function entered(user) {
  uid = user.id;
  write(ACCOUNT_KEY, { uid, email: user.email ?? "" });
  set({ email: user.email ?? "", error: "", lost: false });
  if (await useStoredKey()) { set({ phase: "on" }); syncNow(); return; }
  set({ phase: (await fetchKeyRow()) ? "locked" : "setup" });
}

/** この端末だけログアウトする。日記は端末に残る */
export async function signOut() {
  const old = client;
  leave(false);
  client = null;
  // 圏外だと長く待つことがあるので、待つのは少しだけ。ログインの情報はこちらでも消す
  if (old) await Promise.race([old.auth.signOut({ scope: "local" }).catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  old?.auth.stopAutoRefresh();
  drive.forget();
  write(AUTH_KEY, null);
}

function leave(lost) {
  uid = "";
  clearTimeout(timer);
  clearTimeout(retryTimer);
  timer = 0;
  write(ACCOUNT_KEY, null);
  set({ phase: "off", email: "", error: "", okAt: 0, photosLeft: 0, lost });
}

/** ログインが生きているか確かめる。圏外なら投げ、本当に切れていればログアウトの状態にして false */
async function alive() {
  const c = await connect();
  const { data, error } = await c.auth.getSession();
  if (data.session) return data.session.user.id === uid;
  if (isNetwork(error)) throw error ?? new Error("network");
  leave(true);
  return false;
}

/* ---------- 合言葉と鍵 ---------- */

const fetchKeyRow = async () => must(await client.from("nikki_keys").select("key_id, sealed").eq("user_id", uid).maybeSingle());

async function useStoredKey() {
  const saved = await db.getSync("key");
  if (!saved || saved.uid !== uid) return false;
  keys = await box.useMaster(saved.master);
  keyId = saved.keyId;
  synced = !!(await db.getSync("synced"));
  write(TRACK_KEY, uid);
  return true;
}

async function adopt(master, id) {
  await db.clearSync(); // 別のログイン・別の鍵で送った分の控えは使えない。全部を突き合わせ直す
  await db.setSync("key", { uid, keyId: id, master });
  await useStoredKey();
  set({ phase: "on", error: "", unreadable: 0 });
  syncNow();
}

export const unlock = (phrase) => say(async () => {
  const row = await fetchKeyRow();
  if (!row) { set({ phase: "setup" }); return "合言葉がまだ決まっていません。ここで決めてください。"; }
  const master = await box.openMaster(row.sealed, phrase);
  if (!master) return "合言葉が違います。";
  await adopt(master, row.key_id);
});

export const setup = (phrase) => say(async () => {
  const weak = box.weakPhrase(phrase);
  if (weak) return weak;
  const master = box.makeMaster();
  const id = crypto.randomUUID();
  const { error } = await client.from("nikki_keys").insert({ user_id: uid, key_id: id, sealed: await box.sealMaster(master, phrase) });
  if (error?.code === "23505") { set({ phase: "locked" }); return "ほかの端末で、先に合言葉が決められていました。その合言葉を入れてください。"; }
  if (error) throw error;
  await adopt(master, id);
});

/** 使えている端末なら、前の合言葉を忘れていても決め直せる */
export const changePhrase = (phrase) => say(async () => {
  const weak = box.weakPhrase(phrase);
  if (weak) return weak;
  const { master } = await db.getSync("key");
  const rows = must(await client.from("nikki_keys").update({ sealed: await box.sealMaster(master, phrase), updated_at: new Date().toISOString() })
    .eq("user_id", uid).eq("key_id", keyId).select("key_id"));
  if (!rows.length) return "クラウドの鍵が、この端末のものと違います。いったん同期してからお試しください。";
});

/** クラウドに預けた分を全部消して、ログアウトする。端末の日記は残る */
export const deleteCloud = () => say(async () => {
  if (!(await alive())) return "ログインし直してください。";
  await wipeCloud();
});
const WIPE_KEY = "nikki-wiping"; // 消している途中の印。写真が多いと時間がかかるので、途中で閉じても、次に開いたときに続きをする
const isWiping = () => !!uid && read(WIPE_KEY) === uid;
async function wipeCloud() {
  await navigator.locks.request("nikki-sync", () => navigator.locks.request("nikki-photos", async () => {
    if (state.phase === "on" && !isWiping()) await bringBack();
    write(WIPE_KEY, uid);
    must(await client.from("nikki_items").delete().eq("user_id", uid));
    if (await drive.ready()) {
      await drive.remove([...(await drive.all()).keys()]);
      await drive.disconnect();
    }
    await emptyOld();
    must(await client.from("nikki_keys").delete().eq("user_id", uid));
    await db.clearSync();
    write(TRACK_KEY, null);
    write(WIPE_KEY, null);
    keys = null;
    synced = false;
  }));
  await signOut();
}

/* ---------- 日記・まとめ・スポット ---------- */

const PAGE = 1000;
const CHUNK = 400;
const OVERLAP = 30000; // 別の端末とほぼ同時に書いたものを取りこぼさないよう、少し手前から読み直す

/** since よりあとに書かれた行を最後まで読む。続きは「何行目」ではなく時刻で頼む（読む途中で行が動いても飛ばさないように） */
async function pull(since) {
  const out = new Map();
  let from = since;
  for (let same = 0; ;) {
    let q = client.from("nikki_items").select("item_id, data, updated_at").eq("user_id", uid);
    if (from) q = q.gte("updated_at", from);
    const page = must(await q.order("updated_at").order("item_id").range(same, same + PAGE - 1));
    let fresh = 0;
    for (const r of page) {
      if (out.get(r.item_id)?.updated_at !== r.updated_at) fresh++;
      out.set(r.item_id, r);
    }
    if (!fresh) return [...out.values()];
    const last = page.at(-1).updated_at;
    if (last === from) same += page.length;
    else { from = last; same = 0; }
  }
}

async function openRows(rows) {
  let bad = 0;
  const out = await Promise.all(rows.map(async (r) => {
    try {
      const x = await box.decryptItem(keys, r.item_id, r.data);
      if (db.ITEM_STORES.includes(x.store) && typeof x.id === "string" && Number.isFinite(x.at) && (x.removed || x.item?.id === x.id)) return x;
    } catch (e) { console.error(e); }
    bad++;
    return null;
  }));
  return { items: out.filter(Boolean), bad };
}

async function push(list) {
  for (let i = 0; i < list.length; i += CHUNK) {
    const part = list.slice(i, i + CHUNK);
    const at = new Map();
    const rows = (await Promise.all(part.map(async (o) => {
      const item = o.removed ? null : await db.get(o.store, o.id);
      if (!o.removed && !item) return null;
      const id = await box.hideId(keys, o.key);
      const edited = o.removed ? o.at : item.updatedAt || 1;
      at.set(id, edited);
      return { user_id: uid, item_id: id, edited_at: edited, data: await box.encryptItem(keys, id, { store: o.store, id: o.id, at: edited, removed: o.removed, item }) };
    }))).filter(Boolean);
    const kept = must(await client.from("nikki_items").upsert(rows, { onConflict: "user_id,item_id" }).select("item_id, edited_at"));
    await db.sent(part);
    // 送ったものより新しい内容がクラウドにあったら、そちらをもらう
    const newer = kept.filter((r) => Number(r.edited_at) > at.get(r.item_id)).map((r) => r.item_id);
    for (let j = 0; j < newer.length; j += 50) {
      const got = must(await client.from("nikki_items").select("item_id, data").eq("user_id", uid).in("item_id", newer.slice(j, j + 50)));
      if (await db.applyRemote((await openRows(got)).items, false)) {
        await hooks.pulled();
        if (await db.count("outbox")) schedule(); // こちらの分を残したとき（applyRemote のトピック）は、もう一度送る
      }
    }
    set({ pending: await db.count("outbox") });
  }
}

/** 続けてよければ true。鍵が変わっていたら、合言葉の画面に切り替える */
async function runOnce() {
  if (!(await alive())) return false;
  const row = await fetchKeyRow();
  if (row?.key_id !== keyId) { set({ phase: row ? "locked" : "setup" }); return false; }
  const since = synced ? await db.getSync("cursor") : undefined;
  const rows = await pull(since);
  const { items, bad } = await openRows(rows);
  if (await db.applyRemote(items, !synced)) await hooks.pulled();
  if (rows.length && !bad) await db.setSync("cursor", new Date(Math.max(...rows.map((r) => Date.parse(r.updated_at))) - OVERLAP).toISOString());
  await push(await db.getAll("outbox"));
  if (!synced) { await db.setSync("synced", true); synced = true; }
  set({ unreadable: bad });
  return true;
}

let again = false;
let timer = 0;
let retryTimer = 0;
let tries = 0;

export async function syncNow() {
  clearTimeout(retryTimer);
  if (state.phase !== "on") return false;
  if (state.running) { again = true; return false; }
  if (navigator.onLine === false) {
    set({ error: "圏外です。つながったら、自動で送ります。", pending: await db.count("outbox") });
    // 「つながった」という知らせが来ない端末があるので、ときどき自分でも確かめる（圏外の間は通信しない）
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { if (!document.hidden) syncNow(); }, 10000);
    return false;
  }
  set({ running: true });
  let ok = false;
  try {
    if (isWiping()) { if (await alive()) await wipeCloud(); }
    else ok = await navigator.locks.request("nikki-sync", async () => {
      let go;
      do { again = false; go = await runOnce(); } while (go && again);
      return go;
    });
    if (ok) { tries = 0; set({ okAt: Date.now(), error: "" }); }
  } catch (e) {
    console.error(e);
    if (state.phase === "on") { set({ error: errorText(e) }); retry(); }
  }
  set({ running: false, pending: await db.count("outbox") });
  if (ok) syncPhotos();
  if (ok && again) schedule(); // 終わりぎわに書いた分を、取りこぼさない
  return ok;
}

function retry() {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { if (!document.hidden) syncNow(); }, [10, 30, 90, 300][Math.min(tries++, 3)] * 1000);
}

/* ---------- 写真（文章のあとから、裏で少しずつ） ---------- */

const SEAL = 28; // 暗号化すると、中身よりちょうどこれだけ大きくなる（crypto.js）
const flag = (id) => "up:" + id; // クラウドにあると分かっている写真に付ける控え
const cloudName = (id) => box.hideId(keys, "photo:" + id);
let photosBusy = false;
let photosAgain = false;
let photosFresh = false; // やりとりの途中で、書いたばかりの日記の写真が増えたかもしれない
let checkSize = true; // 使っている量が変わったので、上限を超えていないか確かめる
export const sizeChanged = () => { checkSize = true; };

/* 写真の置き場所は Google ドライブ。つないでいないときや切れたときは、前からの置き場所（Supabase）を使う。
   前の版の端末が前の置き場所へ送ることもあるので、読むときは両方を見る */

async function oldGet(file) {
  const { data, error } = await client.storage.from(BUCKET).download(`${uid}/${file}`);
  if (!error) return data;
  const status = Number(error.status ?? error.statusCode ?? error.originalError?.status);
  if (status === 404 || status === 400) return null;
  throw error;
}
async function oldFiles() {
  const out = new Map();
  for (;;) {
    const page = must(await client.storage.from(BUCKET).list(uid, { limit: 1000, offset: out.size, sortBy: { column: "name", order: "asc" } }));
    const before = out.size;
    for (const f of page) out.set(f.name, f.metadata?.size);
    if (out.size === before) return out;
  }
}
async function oldRemove(names) {
  for (let i = 0; i < names.length; i += 200) must(await client.storage.from(BUCKET).remove(names.slice(i, i + 200).map((n) => `${uid}/${n}`)));
}
async function emptyOld() {
  for (;;) {
    const names = [...(await oldFiles()).keys()];
    if (!names.length) return;
    await oldRemove(names);
    if ((await oldFiles()).size >= names.length) throw new Error("写真を消せませんでした。");
  }
}

async function driveReady() {
  const on = await drive.ready();
  if (state.driveLost !== drive.lost) set({ driveLost: drive.lost });
  return on;
}
const cloudGet = async (file) => ((await driveReady()) ? await drive.get(file) : null) ?? oldGet(file);
async function cloudPut(file, blob) {
  if (await driveReady()) return drive.put(file, blob);
  must(await client.storage.from(BUCKET).upload(`${uid}/${file}`, blob, { upsert: true, contentType: "application/octet-stream" }));
}
async function cloudRemove(files) {
  if (await driveReady()) await drive.remove(files);
  await oldRemove(files);
}

/** クラウドに無ければ null */
async function download(name, end) {
  const data = await cloudGet(name + end);
  if (!data) return null;
  const bytes = await box.decryptBytes(keys, name + end, new Uint8Array(await data.arrayBuffer()));
  return new Blob([bytes], { type: imageType(bytes) });
}

/** 送る。大きい版を外してある写真は送り直せないので、クラウドにあるかだけを確かめて、無ければ false */
async function sendPhoto(id) {
  const p = await db.get("photos", id);
  if (!p) return true;
  const name = await cloudName(id);
  if (!p.full && !(await download(name, ".t"))) return false;
  // 小さい版があれば大きい版も必ずある、という順に送る
  if (p.full) for (const [end, blob] of [[".f", p.full], [".t", p.thumb]]) {
    const body = new Blob([await box.encryptBytes(keys, name + end, new Uint8Array(await blob.arrayBuffer()))]);
    await cloudPut(name + end, body);
  }
  await db.setSync(flag(id), true);
  return true;
}

/** 受け取った大きさを返す。まだクラウドに無ければ 0（撮った端末が送り終えていない） */
async function fetchPhoto(id, withFull) {
  const name = await cloudName(id);
  const thumb = await download(name, ".t");
  const full = thumb && withFull ? await download(name, ".f") : null;
  if (!thumb || (withFull && !full)) return 0;
  const photo = { id, thumb, ...(full && { full }) };
  await db.put("photos", photo);
  await db.setSync(flag(id), true);
  hooks.photo(id);
  return sizeOf(photo);
}

/** 外してある大きい版を取り寄せる。{ blob } か { reason: 出せない理由 } を返す。keep なら端末にも戻す */
export async function fetchFull(id, keep) {
  if (state.phase !== "on") return { reason: "大きい写真は、同期にログインすると見られます。", stop: true };
  if (navigator.onLine === false) return { reason: "電波がないので、小さい写真を出しています。", stop: true };
  try {
    await connect();
    const blob = await download(await cloudName(id), ".f");
    if (!blob) return { reason: "大きい写真は、まだクラウドに届いていません。" };
    if (keep) await db.keepFull(id, blob).then(sizeChanged, console.error);
    return { blob };
  } catch (e) {
    console.error(e);
    return { reason: isNetwork(e) ? "つながらないので、小さい写真を出しています。" : "大きい写真を取り寄せられませんでした。", stop: isNetwork(e) };
  }
}

/** クラウドに預けてある写真のファイル。名前 → 大きさ */
async function cloudFiles() {
  const out = await oldFiles();
  if (await driveReady()) for (const [name, f] of await drive.all()) out.set(name, f.size);
  return out;
}

const CHECK_KEY = "nikki-cloud-check"; // { uid, at, drive }。さいごに、写真がクラウドにあるかを確かめたとき
/** 控えから写真を戻したときなど、次の同期で確かめ直す */
export const recheckCloud = () => { const last = read(CHECK_KEY); if (last) write(CHECK_KEY, { ...last, at: 0 }); };
/** 1日に1回、「クラウドにある」と印を付けた写真が、ほんとうにあるかを確かめる。無ければ印を外して、あとの流れで送り直す。
    Googleドライブの画面で消したときや、別の端末が片づけたあとに日記が戻ったときのため */
async function checkCloud() {
  const last = read(CHECK_KEY)?.uid === uid ? read(CHECK_KEY) : null;
  if (last?.lost && !state.fullLost) set({ fullLost: last.lost });
  if (last && Math.abs(Date.now() - last.at) < 86400000) return;
  const onDrive = await driveReady();
  if (!onDrive && (state.driveLost || last?.drive)) return; // ドライブが見えないだけで、写真はある
  const marks = (await db.getKeys("sync")).filter((k) => k.startsWith("up:")).map((k) => k.slice(3));
  let lost = 0; // 大きい版が、ここにもクラウドにも無い写真
  if (marks.length) {
    if (onDrive) await drive.all(true);
    const cloud = await cloudFiles(), used = await usedPhotos();
    const full = new Map((await db.getInParts("photos")).map((p) => [p.id, !!p.full]));
    const again = [];
    for (const id of marks) {
      if (!used.has(id)) continue;
      const name = await cloudName(id);
      if (cloud.has(name + ".f") && cloud.has(name + ".t")) continue;
      if (full.get(id)) again.push(flag(id));
      else if (!cloud.has(name + ".f")) lost++;
    }
    if (again.length) await db.removeSync(again);
  }
  set({ fullLost: lost });
  write(CHECK_KEY, { uid, at: Date.now(), drive: onDrive, lost });
}

/** クラウドで写真が使っている量 { old, drive, space, copied }。ドライブにつないでいなければ drive は null。調べられないときは null */
export async function cloudUsage() {
  if (state.phase !== "on" || navigator.onLine === false) return null;
  try {
    if (!(await alive())) return null;
    drive.recheck();
    const old = await oldFiles();
    const sum = (sizes) => sizes.reduce((n, size) => n + (size ?? 0), 0);
    const out = { old: sum([...old.values()]), drive: null, space: null, copied: false };
    if (!(await driveReady())) return out;
    const there = await drive.all(true);
    out.drive = sum([...there.values()].map((f) => f.size));
    out.copied = [...old].every(([name, size]) => there.get(name)?.size === size);
    out.space = await drive.space();
    return out;
  } catch (e) { console.error(e); return null; }
}

/* ---------- 前の置き場所からドライブへ移す ---------- */

const MOVE_KEY = "nikki-drive-move"; // ドライブにつないだ端末だけが移す（2台で同時にやらないように）

/** まだドライブに無いものを写す。前の置き場所の分は消さない。途中で切れても、次は残りから */
async function copyToDrive() {
  if (!read(MOVE_KEY) || !(await driveReady())) return;
  const [old, there] = [await oldFiles(), await drive.all(true)];
  const jobs = [...old].filter(([name, size]) => there.get(name)?.size !== size).map(([name]) => name);
  const taken = new Set();
  let left = jobs.length, failed = null;
  set({ moveLeft: left });
  await inThrees(jobs, async (name) => {
    if (state.phase !== "on") return false;
    try {
      const blob = await oldGet(name);
      if (blob) await drive.put(name, blob, true);
    } catch (e) {
      failed ??= e;
      return isNetwork(e) ? false : undefined;
    }
    set({ moveLeft: --left });
  }, async () => {
    const on = () => state.phase === "on";
    if (!on()) return false;
    try { await sendFresh(taken, on); } catch (e) { failed ??= e; if (isNetwork(e)) return false; }
  });
  if (failed) throw failed;
  if (state.phase === "on") write(MOVE_KEY, null);
}

/** 前の置き場所を空にする。1つずつ、ドライブに同じ大きさであると確かめてから */
export const clearOld = () => say(async () => {
  if (!(await alive())) return "ログインし直してください。";
  return navigator.locks.request("nikki-photos", async () => {
    if (!(await driveReady())) return "Googleドライブにつながっていません。";
    const there = await drive.all(true);
    const old = [...await oldFiles()];
    if (old.some(([name, size]) => there.get(name)?.size !== size)) { write(MOVE_KEY, true); syncPhotos(); return "まだドライブに写していない写真があります。写し終わってから、もう一度お試しください。"; }
    await oldRemove(old.map(([name]) => name));
  });
});

/** Google の画面から戻ってきたあと */
const finishDrive = (back) => say(async () => {
  if (back.error) return back.error === "access_denied" ? "Googleドライブにつなぐのを、やめました。" : "Googleドライブにつなげませんでした。";
  if (!(await alive())) return "先に、同期にログインしてください。";
  try { await drive.finish(back); } catch (e) {
    if (e.code === "scope") return "ドライブを使う許可に印が付いていませんでした。もう一度つないで、印を付けてください。";
    if (e.code || e.status) return `Googleドライブにつなげませんでした（${e.code ?? e.status}）。もう一度お試しください。`;
    throw e;
  }
  write(MOVE_KEY, true);
  set({ driveLost: false });
  hooks.driveLinked?.();
});

/** 上限を超えていたら、長く見ていない写真から大きい版を外す。クラウドに同じ大きさであると確かめたものだけ */
async function trim() {
  const list = await db.getInParts("photos");
  let bytes = list.reduce((n, p) => n + sizeOf(p), 0);
  const limit = limitBytes();
  if (bytes <= limit) return;
  const marks = new Set(await db.getKeys("sync"));
  const able = oldestSeen(list.filter((p) => p.full && marks.has(flag(p.id)) && !isFresh(p))); // この30日に入れた写真は外さない
  if (!able.length) return;
  if (await driveReady()) await drive.all(true); // 覚えている一覧は、ドライブで消したことを知らない
  const cloud = await cloudFiles();
  const gone = [];
  let fulls = list.reduce((n, p) => n + (p.full?.size ?? 0), 0);
  for (const p of able) {
    if (bytes <= limit * ROOM || fulls <= fullRoom()) break; // 小さい版だけで上限に近くても、よく見る写真の大きい版は残す
    if (cloud.get((await cloudName(p.id)) + ".f") !== p.full.size + SEAL) continue;
    gone.push(p.id);
    bytes -= p.full.size;
    fulls -= p.full.size;
  }
  await db.dropFull(gone);
  forgetSeen(gone);
  hooks.trimmed?.();
}
const ROOM = 0.9; // 1枚入れるたびに外すことにならないよう、少し余裕を作る

/** 使っている写真の id。カメラロールから選んだ表紙のあとに、新しい日記の写真から並べる */
const photosIn = (entries, trips) => new Set([...trips.map(ownCover).filter(Boolean), ...entries.sort((a, b) => b.date.localeCompare(a.date)).flatMap((e) => e.photos)].map((p) => p.id));
const usedPhotos = async () => photosIn(await db.getEntries(), await db.getAll("trips"));
/** 「最近消した日記」の写真。戻せる間は、クラウドからも消さない */
const gonePhotos = async () => new Set((await db.getAll("gone")).flatMap((x) => x.entry.photos).map((p) => p.id));
/** 写真を消す前に使う。iPhone では遅いが、控えではなく元の日記を見る（控えに漏れがあると、使っている写真まで消してしまうため） */
const surelyUsed = async () => photosIn(await db.getAll("entries"), await db.getAll("trips"));

/** 3つずつ並べて進める。before は、1つ始める前に毎回することで、false を返すとそこでやめる */
async function inThrees(jobs, work, before) {
  const worker = async () => {
    while (jobs.length) {
      if (await before?.() === false || !jobs.length) return;
      if (await work(jobs.shift()) === false) return;
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

const justAdded = (id) => Date.now() - parseInt(id, 10) < 86400000; // 写真の id は、入れた時刻で始まる
const newestFirst = (a, b) => parseInt(b, 10) - parseInt(a, 10);

/** 古い写真を何百枚もやりとりしている途中でも、書いたばかりの日記の写真は、待たせずに送る。
    taken は、もう手を付けた写真。on は、まだ続けてよいか */
async function sendFresh(taken, on) {
  if (!photosFresh) return;
  photosFresh = false;
  const [used, local, marks] = await Promise.all([usedPhotos(), db.getKeys("photos"), db.getKeys("sync")]);
  const up = new Set(marks);
  for (const id of local.filter((id) => used.has(id) && justAdded(id) && !up.has(flag(id))).sort(newestFirst)) {
    if (!on()) return;
    if (taken.has(id)) continue;
    taken.add(id);
    await sendPhoto(id);
    set({}); // 「送信待ち」の印を消す
  }
}

async function syncPhotos() {
  if (photosBusy) { photosAgain = photosFresh = true; return; }
  photosBusy = true;
  let done = false;
  try {
    await navigator.locks.request("nikki-photos", async () => {
      let broken = null; // 1枚だけの問題。片づけなど、ほかの仕事は済ませてから知らせる
      if (state.phase === "on") await checkCloud();
      do {
        photosAgain = false;
        const forKey = keyId;
        const [used, local, marks] = await Promise.all([usedPhotos(), db.getKeys("photos"), db.getKeys("sync")]);
        const have = new Set(local);
        const up = new Set(marks.filter((k) => k.startsWith("up:")).map((k) => k.slice(3)));
        // 書いたばかりの日記の写真を先に送る。残りは、新しい日記の写真から
        const rest = [...used].filter((id) => !have.has(id) || !up.has(id));
        const first = rest.filter((id) => have.has(id) && justAdded(id)).sort(newestFirst);
        const jobs = [...new Set([...first, ...rest])];
        const taken = new Set();
        let left = jobs.length, missing = 0;
        set({ photosLeft: left });
        if (left) { checkSize = true; drive.recheck(); } // 別の端末がドライブにつないだかもしれない
        let bytes = jobs.some((id) => !have.has(id)) ? (await usage()).bytes : 0; // 受け取る写真があるときだけ量る
        let failed = null;
        await inThrees(jobs, async (id) => {
          if (state.phase !== "on" || keyId !== forKey) return false;
          if (taken.has(id)) return set({ photosLeft: --left }); // 順番が来る前に、もう送った
          taken.add(id);
          try {
            if (have.has(id)) { if (!(await sendPhoto(id))) missing++; }
            else {
              // 新しい日記の写真から受け取る。上限に近づいたら、残りは小さい版だけにする
              const got = await fetchPhoto(id, bytes < limitBytes() * ROOM);
              bytes += got;
              if (!got) missing++;
            }
          } catch (e) {
            failed ??= e;
            if (isNetwork(e)) return false;
            return; // この1枚だけの問題なら、ほかの写真は続ける。失敗した分は、あとでやり直す
          }
          set({ photosLeft: --left });
        }, async () => {
          const on = () => state.phase === "on" && keyId === forKey;
          if (!on()) return false;
          try { await sendFresh(taken, on); } catch (e) { failed ??= e; if (isNetwork(e)) return false; }
        });
        if (failed && isNetwork(failed)) throw failed;
        broken = failed;
        if (state.phase !== "on" || keyId !== forKey) return;
        set({ photosMissing: missing });
        // 日記や表紙から外して1日たち、この端末から掃除した写真は、クラウドからも消す
        let gone = [...up].filter((id) => !used.has(id) && !have.has(id));
        if (gone.length) {
          const sure = await surelyUsed(), kept = await gonePhotos();
          gone = gone.filter((id) => !sure.has(id) && !kept.has(id));
        }
        for (let i = 0; i < gone.length; i += 100) {
          const part = gone.slice(i, i + 100);
          const names = await Promise.all(part.map(cloudName));
          await cloudRemove(names.flatMap((n) => [n + ".t", n + ".f"]));
          await db.removeSync(part.map(flag));
        }
      } while (photosAgain);
      await copyToDrive();
      if (checkSize) { checkSize = false; await trim(); }
      if (broken) throw broken;
    });
    done = true;
  } catch (e) {
    console.error(e);
    checkSize = true;
    if (state.phase === "on") { set({ error: `写真：${errorText(e)}` }); retry(); }
  } finally {
    photosBusy = false;
  }
  if (done && photosAgain && state.phase === "on") syncPhotos(); // ドライブへ写している間などに増えた分
}

/** クラウドを消すと取り寄せられなくなるので、その前に、無い写真と外してある大きい版を全部この端末へ戻す */
async function bringBack() {
  const small = new Set((await db.getAll("photos")).filter((p) => !p.full).map((p) => p.id));
  const have = new Set(await db.getKeys("photos"));
  await inThrees([...(await surelyUsed())].filter((id) => small.has(id) || !have.has(id)), async (id) => {
    if (!have.has(id)) return void await fetchPhoto(id, true);
    const full = await download(await cloudName(id), ".f");
    if (full) await db.keepFull(id, full);
  });
}

/** 文か写真が、まだクラウドに届いていない日記の id */
export async function unsent(entries) {
  if (state.phase !== "on") return new Set();
  const [outbox, photos, marks] = await Promise.all(["outbox", "photos", "sync"].map(db.getKeys));
  const words = new Set(outbox), here = new Set(photos), up = new Set(marks);
  return new Set(entries.filter((e) => words.has(`entries:${e.id}`) || e.photos.some((p) => here.has(p.id) && !up.has(flag(p.id)))).map((e) => e.id));
}

/* ---------- いつ同期するか ---------- */

function schedule() {
  db.count("outbox").then((n) => set({ pending: n })).catch(console.error);
  if (state.phase !== "on") return;
  tries = 0;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = 0; syncNow(); }, 800);
}

/** アプリを開いたときに1回だけ呼ぶ */
export async function start(given) {
  hooks = { ...hooks, ...given };
  db.onChange(schedule);
  // 開いたとき・戻ったときに取り込み、離れるときは待たずに送る
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (timer) { clearTimeout(timer); timer = 0; syncNow(); } }
    else if (drive.recheck(), state.pending || state.photosLeft || state.error || Date.now() - state.okAt > 15000) { tries = 0; syncNow(); }
  });
  addEventListener("online", () => { tries = 0; syncNow(); });

  const key = await db.getSync("key");
  if (key) write(TRACK_KEY, key.uid); // 控えを取り続ける（ログアウト中に消したものも、次に送れるように）
  const google = drive.takeReturn();
  const back = new URLSearchParams(location.hash.slice(1)); // メールのリンクをそのまま開いて戻ってきたとき
  if (back.get("access_token") && back.get("refresh_token")) {
    history.replaceState(null, "", location.pathname);
    const failed = await say(async () => {
      await entered(must(await (await connect()).auth.setSession({ access_token: back.get("access_token"), refresh_token: back.get("refresh_token") })).user);
    });
    if (failed) set({ phase: "off", error: failed });
    return;
  }
  const account = read(ACCOUNT_KEY);
  if (!account?.uid) return set({ phase: "off" });
  uid = account.uid;
  set({ email: account.email, pending: await db.count("outbox") });
  if (await useStoredKey()) {
    set({ phase: "on" });
    if (google) { const failed = await finishDrive(google); if (failed) hooks.driveFailed?.(failed); }
    syncNow();
    return;
  }
  // 合言葉を入れる前に閉じていた
  const failed = await say(async () => { if (await alive()) set({ phase: (await fetchKeyRow()) ? "locked" : "setup" }); });
  if (failed) { uid = ""; set({ phase: "off", error: failed }); }
}
