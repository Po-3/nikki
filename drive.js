// 写真（暗号化済み）の置き場所としての Google ドライブ。
// - 端末とドライブが直接やりとりする。Supabase の関数からもらうのは、1時間ほどで切れる鍵だけ
// - 見えるのは、このアプリが作ったファイルだけ（drive.file）。ほかのファイルには触れない
import { SUPABASE_URL, SUPABASE_KEY, GOOGLE_CLIENT_ID, GOOGLE_API, GOOGLE_LOGIN } from "./config.js";

const FOLDER = "application/vnd.google-apps.folder";
const FOLDER_NAME = "にっきの写真（消さないでください）";
const LINKED_KEY = "nikki-drive-linked"; // この端末で、つながっているのを見たことがあるか
const LOGIN_KEY = "nikki-drive-login"; // Google の画面へ行っている間だけ置く
const files = new Map();               // 名前 → { id, size }。知っているものだけ
let complete = false;                  // files が全部そろっているか
let session = async () => "";          // Supabase のログインの札をもらう
let key = null;                        // { token, until }
let linked = null;                     // つながっているか。まだ調べていなければ null
let folderId = null;                   // 探している・作っている途中なら、その約束
let asking = null;
export let lost = false;               // つないであったが、切れた

export const available = !!GOOGLE_CLIENT_ID;
export const use = (getSession) => { session = getSession; forget(); };
export function forget() {
  files.clear();
  complete = false;
  key = linked = null;
  folderId = asking = null;
  lost = false;
}

async function server(body) {
  const res = await fetch(`${SUPABASE_URL}/functions/v1/nikki-drive`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await session()}`, apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(`drive server: ${data.error ?? res.status}`), { code: data.error, status: res.status });
  linked = data.linked;
  try { linked ? localStorage.setItem(LINKED_KEY, "1") : localStorage.removeItem(LINKED_KEY); } catch { /* なくても動く */ }
  lost = !!data.lost;
  key = data.token ? { token: data.token, until: Date.now() + (data.seconds - 120) * 1000 } : null;
  return data;
}

/** つながっていれば true。電波がないときなど、調べられなければ投げる */
export async function ready() {
  if (!available || linked === false) return false;
  if (!key || Date.now() > key.until) {
    try { await (asking ??= server({ action: "token" }).finally(() => { asking = null; })); } catch (e) {
      // つないだことがないのにサーバー側の具合が悪いときは、前からの置き場所を使う（写真の同期を止めない）
      if (!e.status || localStorage.getItem(LINKED_KEY)) throw e;
      return false;
    }
  }
  return linked;
}
/** 切れたか、別の端末でつないだかもしれないので、次に使うときに調べ直す */
export const recheck = () => { if (linked === false) linked = null; };

async function ask(path, init = {}, again = true) {
  if (!(await ready())) throw new Error("drive: not linked");
  const res = await fetch(GOOGLE_API + path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${key.token}` }, signal: AbortSignal.timeout(90000) });
  if (res.status === 401 && again) { key = null; return ask(path, init, false); }
  if (res.ok) return res;
  const data = await res.json().catch(() => ({}));
  const reason = data.error?.errors?.[0]?.reason ?? "";
  throw Object.assign(new Error(`drive ${res.status}: ${reason || data.error?.message || ""}`), { status: res.status, code: reason });
}

async function search(q, page) {
  const p = new URLSearchParams({ q: `${q} and trashed = false`, pageSize: "1000", orderBy: "createdTime", fields: "nextPageToken,files(id,name,size)", ...(page && { pageToken: page }) });
  return (await ask(`/drive/v3/files?${p}`)).json();
}

/** 全部のファイル。名前 → { id, size } */
export async function all(fresh = false) {
  if (complete && !fresh) return files;
  const found = new Map(), extra = [];
  let page;
  do {
    const part = await search(`mimeType != '${FOLDER}'`, page);
    // 返事が途中で消えると、同じものが2つできることがある。先にできたほうを使う
    for (const f of part.files) found.has(f.name) ? extra.push(f.id) : found.set(f.name, { id: f.id, size: Number(f.size) });
    page = part.nextPageToken;
  } while (page);
  if (fresh) { files.clear(); folderId = null; } // 置き場所のフォルダも、消されているかもしれないので探し直す
  for (const [name, f] of found) files.set(name, f);
  complete = true;
  for (const id of extra) await erase(id).catch(console.error);
  return files;
}

async function find(name) {
  if (files.has(name)) return files.get(name);
  const f = (await search(`name = '${name}'`)).files.find((x) => x.name === name);
  if (f) files.set(name, { id: f.id, size: Number(f.size) });
  return files.get(name);
}

const folder = () => folderId ??= makeFolder().catch((e) => { folderId = null; throw e; });
async function makeFolder() {
  const [old] = (await search(`mimeType = '${FOLDER}'`)).files;
  if (old) return old.id;
  const res = await ask("/drive/v3/files?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER }) });
  return (await res.json()).id;
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** 置いて、届いた中身が同じかを確かめる。同じ名前・同じ大きさのものがもうあれば何もしない（写真は、あとから中身が変わらない）。
    listed は、直前に全部の一覧を読んであるとき（1つずつ探すのを省く） */
export async function put(name, blob, listed = false) {
  if ((listed ? files.get(name) : await find(name))?.size === blob.size) return;
  const parent = await folder();
  const edge = "nikki" + crypto.randomUUID();
  const body = new Blob([
    `--${edge}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent], mimeType: "application/octet-stream" })}\r\n`,
    `--${edge}\r\nContent-Type: application/octet-stream\r\n\r\n`, blob, `\r\n--${edge}--`,
  ]);
  const made = await (await ask("/upload/drive/v3/files?uploadType=multipart&fields=id,size,sha256Checksum", {
    method: "POST", headers: { "Content-Type": `multipart/related; boundary=${edge}` }, body,
  })).json();
  const mine = hex(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));
  if (Number(made.size) !== blob.size || made.sha256Checksum !== mine) {
    await erase(made.id).catch(console.error);
    throw new Error("drive: 届いた中身が違います");
  }
  const old = files.get(name);
  files.set(name, { id: made.id, size: blob.size });
  if (old) await erase(old.id).catch(console.error); // 大きさが違うものは、書きかけか古いもの
}

/** 無ければ null */
export async function get(name, again = true) {
  const f = await find(name);
  if (!f) return null;
  try { return await (await ask(`/drive/v3/files/${f.id}?alt=media`)).blob(); } catch (e) {
    if (e.status !== 404) throw e;
    files.delete(name); // 覚えていた場所が古い。探し直す
    return again ? get(name, false) : null;
  }
}

const erase = (id) => ask(`/drive/v3/files/${id}`, { method: "DELETE" }).catch((e) => { if (e.status !== 404) throw e; });
export async function remove(names) {
  for (const name of names) {
    const f = await find(name);
    if (!f) continue;
    await erase(f.id);
    files.delete(name);
  }
}

/** Google の空き。無制限なら limit は null */
export async function space() {
  const { storageQuota: q } = await (await ask("/drive/v3/about?fields=storageQuota")).json();
  return { limit: q.limit ? Number(q.limit) : null, used: Number(q.usage) };
}

/* ---------- つなぐ ---------- */

const home = () => new URL("./", location.href).href.split(/[?#]/)[0];
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/** Google の画面へ移る。許可すると、このアプリへ戻ってくる */
export async function goConnect() {
  const state = random(), verifier = random();
  localStorage.setItem(LOGIN_KEY, JSON.stringify({ state, verifier }));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
  location.assign(`${GOOGLE_LOGIN}?${new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: home(), response_type: "code", scope: "https://www.googleapis.com/auth/drive.file",
    access_type: "offline", prompt: "consent", state,
    code_challenge: btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""), code_challenge_method: "S256",
  })}`);
}

/** Google の画面から戻ってきたところなら、その返事を1回だけ返す。アドレスからはすぐに消す */
export function takeReturn() {
  const p = new URLSearchParams(location.search);
  if (!p.get("state") || !(p.get("code") || p.get("error"))) return null;
  history.replaceState(null, "", home());
  let kept;
  try { kept = JSON.parse(localStorage.getItem(LOGIN_KEY)); localStorage.removeItem(LOGIN_KEY); } catch { /* 下で断る */ }
  if (!kept || kept.state !== p.get("state")) return null; // こちらから頼んだものではない
  return { code: p.get("code"), error: p.get("error"), verifier: kept.verifier };
}

export async function finish({ code, verifier }) {
  forget();
  await server({ action: "connect", code, verifier, redirect: home() });
}
export async function disconnect() {
  await server({ action: "disconnect" });
  forget();
}
