// 日記はこの端末の中（IndexedDB）に保存する。同期を使うときも、ここにあるものが元になる。
const DB_NAME = "nikki";
const STORES = { entries: "id", trips: "id", spots: "id", photos: "id", outbox: "key", sync: "id" };
export const ITEM_STORES = ["entries", "trips", "spots"];
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 6);
    req.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES)) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // 裏に回っている間に接続を切られることがある。次に使うときに開き直す
      db.onclose = () => { opening = undefined; };
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
    req.onerror = () => { opening = undefined; reject(req.error); };
  });
  return opening;
}

/** work が返した要求の結果、または work が返した関数の結果を返す */
async function run(stores, mode, work) {
  let db = await open();
  let tx;
  try {
    tx = db.transaction(stores, mode);
  } catch {
    opening = undefined;
    db = await open();
    tx = db.transaction(stores, mode);
  }
  return new Promise((resolve, reject) => {
    const out = work(tx);
    tx.oncomplete = () => resolve(typeof out === "function" ? out() : out?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

/* 同期を使っている間だけ、変えたものを「まだ送っていない」と控える（日記の保存と同時に書くので、片方だけにはならない） */
const TRACK_KEY = "nikki-sync-user";
let changed = () => {};
export const onChange = (fn) => { changed = fn; };
export const isTracking = () => { try { return !!localStorage.getItem(TRACK_KEY); } catch { return false; } };
const note = (tx, store, id, at, removed) => tx.objectStore("outbox").put({ key: `${store}:${id}`, store, id, at, removed });

export const getAll = (store) => run(store, "readonly", (tx) => tx.objectStore(store).getAll());
export const getKeys = (store) => run(store, "readonly", (tx) => tx.objectStore(store).getAllKeys());
export const get = (store, id) => run(store, "readonly", (tx) => tx.objectStore(store).get(id));
export const count = (store) => run(store, "readonly", (tx) => tx.objectStore(store).count());

/** まとめて保存する。{ entries: [...], spots: [...] } のように渡す。gone の日記は同時に消す。どれかで失敗したら全部なかったことになる */
export async function putAll(groups, gone = []) {
  const tracked = isTracking();
  await run([...Object.keys(groups), "outbox"], "readwrite", (tx) => {
    for (const [store, items] of Object.entries(groups)) {
      for (const x of items) {
        tx.objectStore(store).put(x);
        if (tracked && ITEM_STORES.includes(store)) note(tx, store, x.id, x.updatedAt, false);
      }
    }
    for (const x of gone) {
      tx.objectStore("entries").delete(x.id);
      if (tracked) note(tx, "entries", x.id, Math.max(Date.now(), x.updatedAt + 1), true);
    }
  });
  // 写真だけのときは知らせない。古い写真を次々に受け取っている間、日記を送るのがずっと先のばしになるため
  if (tracked && (gone.length || Object.keys(groups).some((s) => ITEM_STORES.includes(s)))) changed();
}
export const put = (store, item) => putAll({ [store]: [item] });

export async function remove(store, id) {
  const tracked = isTracking() && ITEM_STORES.includes(store);
  await run([store, "outbox"], "readwrite", (tx) => {
    const old = tx.objectStore(store).get(id);
    old.onsuccess = () => {
      tx.objectStore(store).delete(id);
      // 別の端末の時計が進んでいても、消したことが負けないようにする
      if (tracked) note(tx, store, id, Math.max(Date.now(), (old.result?.updatedAt ?? 0) + 1), true);
    };
  });
  if (tracked) changed();
}

/** 写真の大きい版だけを外す（小さい版は残す） */
export const dropFull = (ids) => run("photos", "readwrite", (tx) => {
  const store = tx.objectStore("photos");
  for (const id of ids) {
    const cur = store.get(id);
    cur.onsuccess = () => { if (cur.result?.full) store.put({ id, thumb: cur.result.thumb }); };
  }
});
/** 取り寄せた大きい版を戻す。その間に写真ごと消されていたら何もしない */
export const keepFull = (id, full) => run("photos", "readwrite", (tx) => {
  const store = tx.objectStore("photos");
  const cur = store.get(id);
  cur.onsuccess = () => { if (cur.result && !cur.result.full) store.put({ ...cur.result, full }); };
});

/* ---------- 同期用（控えは付けない） ---------- */

export const getSync = async (id) => (await get("sync", id))?.value;
export const setSync = (id, value) => run("sync", "readwrite", (tx) => tx.objectStore("sync").put({ id, value }));
export const clearSync = () => run(["sync", "outbox"], "readwrite", (tx) => { tx.objectStore("sync").clear(); tx.objectStore("outbox").clear(); });
export const removeSync = (ids) => run("sync", "readwrite", (tx) => { ids.forEach((id) => tx.objectStore("sync").delete(id)); });

/** 送り終えた控えを外す。送っている間にまた変えたものは残す */
export const sent = (items) => run("outbox", "readwrite", (tx) => {
  const box = tx.objectStore("outbox");
  for (const it of items) {
    const cur = box.get(it.key);
    cur.onsuccess = () => { if (cur.result?.at === it.at && cur.result.removed === it.removed) box.delete(it.key); };
  }
});

/**
 * クラウドから来たものを、端末の中と突き合わせて書く。あとから変えたほうが勝つ。変わった件数を返す。
 * rows: [{ store, id, at, removed, item }]。first なら、端末にしか無いものを全部「まだ送っていない」に足す
 */
export const applyRemote = (rows, first) => run([...ITEM_STORES, "outbox"], "readwrite", (tx) => {
  let n = 0;
  const box = tx.objectStore("outbox");
  for (const r of rows) {
    const store = tx.objectStore(r.store);
    const cur = store.get(r.id);
    const ob = box.get(`${r.store}:${r.id}`);
    ob.onsuccess = () => {
      const mine = ob.result?.removed ? ob.result.at : cur.result?.updatedAt ?? -1;
      if (r.at > mine || (r.at === mine && !ob.result && !r.removed)) {
        if (r.removed) { if (cur.result) { store.delete(r.id); n++; } }
        else if (JSON.stringify(cur.result) !== JSON.stringify(r.item)) { store.put(r.item); n++; }
        if (ob.result) box.delete(ob.result.key);
      } else if (r.at < mine && !ob.result) {
        note(tx, r.store, r.id, mine, false);
      }
    };
  }
  if (first) {
    const known = new Set(rows.map((r) => `${r.store}:${r.id}`));
    for (const name of ITEM_STORES) {
      const all = tx.objectStore(name).getAll();
      all.onsuccess = () => { for (const x of all.result) if (!known.has(`${name}:${x.id}`)) note(tx, name, x.id, x.updatedAt, false); };
    }
  }
  return () => n;
});
