// 日記はこの端末の中（IndexedDB）にだけ保存する。外へは送らない。
const DB_NAME = "nikki";
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 4);
    req.onupgradeneeded = () => {
      for (const name of ["entries", "trips", "photos", "spots"]) {
        if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // iOS は裏に回っている間に接続を切ることがある。次に使うときに開き直す
      db.onclose = () => { opening = undefined; };
      db.onversionchange = () => { db.close(); opening = undefined; };
      resolve(db);
    };
    req.onerror = () => { opening = undefined; reject(req.error); };
  });
  return opening;
}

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
    const req = work(tx);
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const getAll = (store) => run(store, "readonly", (tx) => tx.objectStore(store).getAll());
export const getKeys = (store) => run(store, "readonly", (tx) => tx.objectStore(store).getAllKeys());
export const get = (store, id) => run(store, "readonly", (tx) => tx.objectStore(store).get(id));
export const put = (store, item) => run(store, "readwrite", (tx) => tx.objectStore(store).put(item));
export const removeMany = (store, ids) => run(store, "readwrite", (tx) => { ids.forEach((id) => tx.objectStore(store).delete(id)); });
export const remove = (store, id) => run(store, "readwrite", (tx) => tx.objectStore(store).delete(id));
/** まとめて保存する。{ entries: [...], spots: [...] } のように渡す。どれかで失敗したら全部なかったことになる */
export const putAll = (groups) => run(Object.keys(groups), "readwrite", (tx) => {
  for (const [store, items] of Object.entries(groups)) items.forEach((x) => tx.objectStore(store).put(x));
});
