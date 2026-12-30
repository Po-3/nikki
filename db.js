// 日記はこの端末の中（IndexedDB）に保存する。同期を使うときも、ここにあるものが元になる。
const DB_NAME = "nikki";
const STORES = { entries: "id", trips: "id", spots: "id", skips: "id", topics: "id", photos: "id", outbox: "key", sync: "id", gone: "id", weather: "id" };
export const ITEM_STORES = ["entries", "trips", "spots", "skips", "topics"];
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 9);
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
    tx.onerror = tx.onabort = (e) => reject(tx.error ?? e?.target?.error ?? new Error("save failed")); // 要求の失敗が届いた時点では、tx.error はまだ空のことがある
  });
}

/* 同期を使っている間だけ、変えたものを「まだ送っていない」と控える（日記の保存と同時に書くので、片方だけにはならない） */
const TRACK_KEY = "nikki-sync-user";
let changed = () => {};
export const onChange = (fn) => { changed = fn; };
export const isTracking = () => { try { return !!localStorage.getItem(TRACK_KEY); } catch { return false; } };
const note = (tx, store, id, at, removed) => tx.objectStore("outbox").put({ key: `${store}:${id}`, store, id, at, removed });

/* ---------- 日記をまとめた控え（iPhone・iPad・Safari） ---------- */

// WebKit は、写真の入ったデータベースから日記を1件読むたびに、写真の一覧を全部見直す。日記2.6万件・写真6千枚だと、全部を読むのに2秒かかる。
// そこで、全部の日記を1件にまとめた控え（pack）を置き、起動のときはそれを読む。元になるのは、いままでどおり entries。
// 控えを作ったあとに変えた日記は、保存と同時に「late:」の印へ id を残し、読むときにそこだけ entries の中身に差し替える
const PACKED = /Apple/.test(navigator.vendor ?? "");
const LATES = IDBKeyRange.bound("late:", "late;");
const [FOLD, TOO_MANY] = [200, 2000]; // 印がこれだけたまったら控えに混ぜる／控えを使わず全部を読み直す
const withPack = (stores, use) => (PACKED && use ? [...stores, "sync"] : stores);
const late = (tx, ids) => { if (PACKED && ids.length) tx.objectStore("sync").put({ id: `late:${Date.now()}-${Math.random().toString(36).slice(2)}`, ids }); };
const lateIds = (marks) => new Set(marks.flatMap((m) => m.ids));
let writes = 0; // 日記・まとめ・スポットを書いた回数。読んでいる間に変わったかを見分ける
let wipes = 0;  // 控えごと消した回数
export const writeCount = () => writes;

/** 控えに、あとから変えた分を当てたもの。並びは entries から読んだときと同じ id の順。控えが使えなければ null */
function readPack(tx, max) {
  const box = tx.objectStore("sync"), pack = box.get("pack"), marks = box.getAll(LATES), now = new Map();
  let ids = null;
  marks.onsuccess = () => {
    if (!pack.result) return;
    ids = lateIds(marks.result);
    if (ids.size > max) { ids = null; return; }
    for (const id of ids) { const e = tx.objectStore("entries").get(id); e.onsuccess = () => now.set(id, e.result); }
  };
  return () => {
    if (!ids) return null;
    if (!ids.size) return pack.result.value;
    return [...pack.result.value.filter((e) => !ids.has(e.id)), ...[...now.values()].filter(Boolean)].sort((a, b) => (a.id < b.id ? -1 : 1));
  };
}

/** すべての日記 */
export async function getEntries() {
  if (!PACKED) return getAll("entries");
  const quick = await run(["entries", "sync"], "readonly", (tx) => readPack(tx, TOO_MANY));
  if (quick) return quick;
  const wiped = wipes;
  const { all, seen } = await run(["entries", "sync"], "readonly", (tx) => {
    const e = tx.objectStore("entries").getAll(), k = tx.objectStore("sync").getAllKeys(LATES);
    return () => ({ all: e.result, seen: k.result });
  });
  // 次からのために控えを作る（待たない）。消すのは、読んだときにあった印だけ
  run(["sync"], "readwrite", (tx) => {
    if (wiped !== wipes) return;
    tx.objectStore("sync").put({ id: "pack", value: all });
    seen.forEach((k) => tx.objectStore("sync").delete(k));
  }).catch(console.error);
  return all;
}

/**
 * 控えが元の日記と同じかを確かめる。{ all: 元の日記, wrong: 食い違っていたので控えを捨てた }。
 * 少しずつ読む間に変わった日記には印が付くので、あとで見る印と合わせれば取り違えない
 */
export async function checkEntries() {
  if (!PACKED) return { all: [], wrong: false };
  const all = await getInParts("entries");
  const { pack, ids } = await run("sync", "readonly", (tx) => {
    const p = tx.objectStore("sync").get("pack"), m = tx.objectStore("sync").getAll(LATES);
    return () => ({ pack: p.result?.value, ids: lateIds(m.result) });
  });
  if (!pack) return { all, wrong: false };
  const kept = new Map(pack.filter((e) => !ids.has(e.id)).map((e) => [e.id, e])), real = all.filter((e) => !ids.has(e.id));
  if (real.length !== kept.size || real.some((e) => JSON.stringify(e) !== JSON.stringify(kept.get(e.id)))) {
    await run("sync", "readwrite", (tx) => tx.objectStore("sync").delete("pack"));
    return { all, wrong: true };
  }
  if (ids.size > FOLD) await foldLates();
  return { all, wrong: false };
}

/** たまった印の分を控えに混ぜて、印を消す */
const foldLates = () => run(["entries", "sync"], "readwrite", (tx) => {
  const box = tx.objectStore("sync"), pack = box.get("pack"), marks = box.getAll(LATES), now = new Map();
  marks.onsuccess = () => {
    const ids = lateIds(marks.result);
    let left = ids.size;
    if (!pack.result || !left) return;
    for (const id of ids) {
      const e = tx.objectStore("entries").get(id);
      e.onsuccess = () => {
        if (e.result) now.set(id, e.result);
        if (--left) return;
        box.put({ id: "pack", value: [...pack.result.value.filter((x) => !ids.has(x.id)), ...now.values()].sort((a, b) => (a.id < b.id ? -1 : 1)) });
        for (const m of marks.result) box.delete(m.id);
      };
    }
  };
});

export const getAll = (store) => run(store, "readonly", (tx) => tx.objectStore(store).getAll());
/** 全部を500件ずつ読む。時間がかかる間も、ほかの読み書きが進む。読む間に変わった分は、混ざることも抜けることもある */
export async function getInParts(store) {
  const all = [];
  for (let part, after; !part || part.length === 500; after = part.at(-1)?.id) {
    part = await run(store, "readonly", (tx) => tx.objectStore(store).getAll(after && IDBKeyRange.lowerBound(after, true), 500));
    all.push(...part);
  }
  return all;
}
export const getKeys = (store) => run(store, "readonly", (tx) => tx.objectStore(store).getAllKeys());
export const get = (store, id) => run(store, "readonly", (tx) => tx.objectStore(store).get(id));
export const count = (store) => run(store, "readonly", (tx) => tx.objectStore(store).count());

/** まとめて保存する。{ entries: [...], spots: [...] } のように渡す。gone の日記は同時に消す。どれかで失敗したら全部なかったことになる */
export async function putAll(groups, gone = []) {
  const tracked = isTracking();
  const ids = [...(groups.entries ?? []), ...gone].map((x) => x.id);
  await run(withPack([...Object.keys(groups), "outbox"], ids.length), "readwrite", (tx) => {
    late(tx, ids);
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
  if (gone.length || Object.keys(groups).some((s) => ITEM_STORES.includes(s))) writes++;
  // 写真だけのときは知らせない。古い写真を次々に受け取っている間、日記を送るのがずっと先のばしになるため
  if (tracked && (gone.length || Object.keys(groups).some((s) => ITEM_STORES.includes(s)))) changed();
}
export const put = (store, item) => putAll({ [store]: [item] });

export async function remove(store, id) {
  const tracked = isTracking() && ITEM_STORES.includes(store);
  await run(withPack([store, "outbox"], store === "entries"), "readwrite", (tx) => {
    if (store === "entries") late(tx, [id]);
    const old = tx.objectStore(store).get(id);
    old.onsuccess = () => {
      tx.objectStore(store).delete(id);
      // 別の端末の時計が進んでいても、消したことが負けないようにする
      if (tracked) note(tx, store, id, Math.max(Date.now(), (old.result?.updatedAt ?? 0) + 1), true);
    };
  });
  if (ITEM_STORES.includes(store)) writes++;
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
export const clearSync = () => run(["sync", "outbox"], "readwrite", (tx) => { wipes++; tx.objectStore("sync").clear(); tx.objectStore("outbox").clear(); });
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
export const applyRemote = (rows, first) => run(withPack([...ITEM_STORES, "outbox", "gone"], true), "readwrite", (tx) => {
  let n = 0;
  const touched = [];
  const box = tx.objectStore("outbox");
  for (const r of rows) {
    const store = tx.objectStore(r.store);
    const cur = store.get(r.id);
    const ob = box.get(`${r.store}:${r.id}`);
    ob.onsuccess = () => {
      const mine = ob.result?.removed ? ob.result.at : cur.result?.updatedAt ?? -1;
      if (r.removed && r.store === "topics" && r.at > mine && cur.result?.auto !== undefined) {
        // 1.40 までは、トピックを空にすると「消した」という印を送っていた。自動で入れたトピックは時刻が古いので、その印に負けて消え、何度も作り直してしまう。印より新しくして残す
        store.put({ ...cur.result, updatedAt: r.at + 1 });
        note(tx, r.store, r.id, r.at + 1, false);
        n++;
      } else if (r.at > mine || (r.at === mine && !ob.result && !r.removed)) {
        const before = n;
        if (r.removed) {
          if (cur.result) {
            store.delete(r.id);
            n++;
            // ほかの端末で消した日記も「最近消した日記」へ。写真を、こちらから先にクラウドから消してしまわないためでもある
            if (r.store === "entries") tx.objectStore("gone").put({ id: r.id, entry: cur.result, at: Date.now() });
          }
        } else if (JSON.stringify(cur.result) !== JSON.stringify(r.item)) {
          store.put(r.item);
          n++;
          if (r.store === "entries") tx.objectStore("gone").delete(r.id); // 戻された
        }
        if (n > before && r.store === "entries") touched.push(r.id);
        if (ob.result) box.delete(ob.result.key);
      } else if (r.at < mine && !ob.result) {
        note(tx, r.store, r.id, mine, false);
      }
      if (r === rows.at(-1)) late(tx, touched);
    };
  }
  if (first) {
    const known = new Set(rows.map((r) => `${r.store}:${r.id}`));
    for (const name of ITEM_STORES) {
      const all = tx.objectStore(name).getAll();
      all.onsuccess = () => { for (const x of all.result) if (!known.has(`${name}:${x.id}`)) note(tx, name, x.id, x.updatedAt, false); };
    }
  }
  return () => { if (n) writes++; return n; };
});

/* 天気。受け取った分を、市区町村と月ごとに残す */
export const keepWeather = (rec) => run("weather", "readwrite", (tx) => tx.objectStore("weather").put(rec));

/* 最近消した日記。この端末だけに置く */
export const keepGone = (entry) => run("gone", "readwrite", (tx) => tx.objectStore("gone").put({ id: entry.id, entry, at: Date.now() }));
export const dropGone = (ids) => run("gone", "readwrite", (tx) => { ids.forEach((id) => tx.objectStore("gone").delete(id)); });
