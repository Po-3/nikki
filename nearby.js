// いまいる場所のまわりにある店や施設の名前を探す。地図のデータは OpenStreetMap（無料・キー不要）。
// 外へ送るのは、およそ10m単位に丸めた今の場所だけ。日記の文は送らない
import { normalize } from "./search.js";
import { away, addOfficial, addBranches, officialNear, mergeOfficial, warm } from "./branches.js";

const SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"]; // 混んでいるときは次へ
export const REACH = [300, 1000, 3000]; // 探す広さ（m）
const ENOUGH = 5;    // これより少なければ、自動で1段広げる
const MOST = 80;     // 並べる数
const SPARSE = 3;    // 1km以内のチェーン店がこれより少なければ、店の少ない所とみなす
const HEDGE = 3000;  // 2つ目のサーバーにも聞くまでの時間
const GOOD = 50;     // おおよその測位を、そのまま使ってよいずれ（m）
const KEEP = 300000; // 同じ所でもう一度押したとき、探し直さずに使い回す時間

const KINDS = {
  station: "駅", halt: "駅", tram_stop: "電停", services: "サービスエリア・道の駅", rest_area: "休憩所・道の駅", aerodrome: "空港", terminal: "空港",
  bus_station: "バスターミナル", ferry_terminal: "のりば", cafe: "カフェ", restaurant: "食事", fast_food: "食事", food_court: "食事", pub: "居酒屋", bar: "バー",
  ice_cream: "アイス", convenience: "コンビニ", supermarket: "スーパー", mall: "ショッピングモール", department_store: "百貨店", bakery: "パン", confectionery: "お菓子",
  gift: "おみやげ", books: "本", chemist: "ドラッグストア", pharmacy: "薬局", hotel: "ホテル", guest_house: "宿", hostel: "宿", motel: "宿", camp_site: "キャンプ場",
  museum: "博物館・美術館", gallery: "ギャラリー", zoo: "動物園", aquarium: "水族館", theme_park: "遊園地", viewpoint: "展望", attraction: "見どころ", picnic_site: "休憩所",
  place_of_worship: "神社・寺など", public_bath: "温泉・銭湯", hospital: "病院", clinic: "医院", doctors: "医院", dentist: "歯科", post_office: "郵便局", bank: "銀行",
  library: "図書館", townhall: "役所", school: "学校", university: "大学", kindergarten: "幼稚園", cinema: "映画館", theatre: "劇場", karaoke_box: "カラオケ",
  fuel: "ガソリンスタンド", police: "警察", fire_station: "消防署", community_centre: "公民館・会館", marketplace: "市場", park: "公園", garden: "庭園", stadium: "競技場",
  sports_centre: "スポーツ施設", castle: "城", monument: "記念碑", memorial: "記念碑", ruins: "史跡", archaeological_site: "史跡", peak: "山", volcano: "山",
  beach: "浜", hot_spring: "温泉", cape: "岬", cave_entrance: "洞窟", waterfall: "滝", lighthouse: "灯台", tower: "塔", observatory: "天文台",
};
const TAGS = ["railway", "aerialway", "aeroway", "highway", "amenity", "tourism", "shop", "leisure", "historic", "natural", "waterway", "man_made", "healthcare", "craft"];
const REST = { shop: "お店", craft: "お店", healthcare: "医院", historic: "史跡", tourism: "見どころ", leisure: "遊び・運動", aerialway: "駅" };

/** 駐車場・トイレ・案内板のような、日記に名前を書かないものは除いて尋ねる。is_in は、広い公園などの中にいるとき用 */
function question({ lat, lon }, reach) {
  const near = `nwr(around:${reach},${lat},${lon})[name]`;
  return `[out:json][timeout:8];is_in(${lat},${lon})->.a;(${[
    `wr(pivot.a)[name][~"^(tourism|leisure|shop|amenity|historic|aeroway)$"~"."]`,
    `${near}[~"^(shop|tourism|historic|leisure|craft|healthcare)$"~"."]`,
    `${near}[amenity][amenity!~"^(parking.*|bicycle_parking|motorcycle_parking|bench|toilets|vending_machine|clock|shower|waste_.*|recycling|post_box|telephone|shelter|drinking_water|smoking_area|taxi|car_sharing|charging_station|atm)$"]`,
    `${near}[~"^(railway|aerialway)$"~"^(station|halt|tram_stop)$"]`,
    `${near}[highway~"^(services|rest_area)$"]`,
    `${near}[natural~"^(peak|volcano|beach|hot_spring|cape|cave_entrance)$"]`,
    `${near}[waterway=waterfall]`,
    `${near}[man_made~"^(lighthouse|tower|observatory)$"]`,
    `${near}[aeroway~"^(aerodrome|terminal)$"]`,
  ].join(";")};);out tags bb 1500;`;
}

/** 日記に入れる名前。支店名があれば続け、駅には「駅」を付ける。name:ja は、name が日本語でないときか、name:ja にだけ支店名があるときに使う */
function nameOf(t) {
  const own = t.name.replace(/\s*[(（][\x20-\x7e]+[)）]$/, "");
  const ja = t["name:ja"] ?? t.name;
  let name = (/[ぁ-んァ-ヶ一-龠]/.test(own) && !(ja.endsWith("店") && !own.endsWith("店")) ? own : ja).replace(/\s+/g, " ").trim();
  const branch = (t["branch:ja"] ?? t.branch ?? "").trim();
  if (branch && !normalize(name).includes(normalize(branch))) name = normalize(branch).includes(normalize(name)) ? branch : `${name} ${branch}`; // 支店名の欄に、店の名前から書いてあることもある
  if (/^(?:station|halt)$/.test(t.railway) && !/駅$/.test(name)) name += "駅";
  return name;
}
function kindOf(t) {
  for (const k of TAGS) if (t[k] && KINDS[t[k]]) return KINDS[t[k]];
  return REST[TAGS.find((k) => t[k] && REST[k])] ?? "";
}

// 支店名の付くことがある所
const CHAIN = /^(?:cafe|restaurant|fast_food|pub|bar|ice_cream|pharmacy|karaoke_box|fuel|car_rental|cinema)$/;
const lacksBranch = (t, name) => (t.shop || t.craft || CHAIN.test(t.amenity)) && !t.branch && !/(?:店|営業所|SS)$/.test(name);

/** 地図のデータを、近い順の [{ name, kind, far }] にする。同じ名前は、近いほうだけ残す。
    支店名の無い店（lacks）は、あとで branches.js が調べて、名前と、同じ名前の片付けをするので、全部残す。at（位置）・brands・wiki はそのときに使う */
export function arrange(elements, here) {
  const found = new Map();
  for (const e of elements) {
    const t = e.tags;
    if (!t?.name || (t.tourism === "information" && !t.amenity && !t.shop && !/^(?:office|visitor_centre)$/.test(t.information))) continue; // 案内板
    const name = nameOf(t), lacks = lacksBranch(t, name), key = lacks ? e : normalize(name), far = away(here, e);
    if (Number.isFinite(far) && (!found.has(key) || far < found.get(key).far)) found.set(key, { name, kind: kindOf(t), far, lacks, at: { lat: e.lat, lon: e.lon, bounds: e.bounds }, brands: [name, t.name, t.brand, t["brand:ja"], t["brand:en"], t["name:ja"], t["name:en"]].filter(Boolean), wiki: t["brand:wikidata"] });
  }
  return [...found.values()].sort((a, b) => a.far - b.far).slice(0, MOST);
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const failed = (why) => Object.assign(new Error(why), { why });

/** 端末に今の場所を聞く。{ lat, lon, rough: 何mくらいずれているかもしれないか }。
    くわしい測位は数秒かかることがあるので、おおよその測位も同時に頼み、十分に正確（GOOD 以内）なら先に使う */
export function locate() {
  const ask = (enableHighAccuracy) => new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
    ({ coords: c }) => resolve({ lat: Number(c.latitude.toFixed(4)), lon: Number(c.longitude.toFixed(4)), rough: c.accuracy }),
    (err) => reject(failed(err.code === 1 ? "denied" : "lost")),
    { enableHighAccuracy, timeout: 12000, maximumAge: 30000 },
  ));
  if (!navigator.geolocation) return Promise.reject(failed("none"));
  const exact = ask(true), quick = ask(false);
  return Promise.any([exact, quick.then((here) => (here.rough <= GOOD ? here : exact))]).catch((err) => quick.catch(() => { throw err.errors[0]; })); // くわしい測位だけ失敗したら、おおよそで
}

/** 1つ目のサーバーに聞き、断られるか HEDGE 待っても返らなければ、2つ目にも聞く。先に返ったほうを使う */
async function ask(query, signal) {
  const done = new AbortController();
  const one = async (server) => {
    const res = await fetch(server, { method: "POST", body: new URLSearchParams({ data: query }), referrerPolicy: "no-referrer", credentials: "omit", signal: AbortSignal.any([signal, done.signal, AbortSignal.timeout(12000)]) });
    const data = res.ok && await res.json();
    if (!data || /error/i.test(data.remark ?? "")) throw failed("busy");
    return data.elements;
  };
  const first = one(SERVERS[0]);
  const second = Promise.race([first.then(() => {}, () => {}), wait(HEDGE)]).then(() => (done.signal.aborted ? [] : one(SERVERS[1])));
  try {
    return await Promise.any([first.then((list) => { done.abort(); return list; }), second]);
  } catch (err) {
    signal.throwIfAborted();
    throw failed("busy");
  } finally { done.abort(); }
}

const kept = new Map(); // 場所と広さ → { at, list }
/** まわりの名前を探す。step は REACH の何番目から始めるか。少なければ自動で広げる。
    { list, step, late, only } を返す。late は、残りの支店名を調べ終わると済む。only は、地図のサービスが使えず、表の店だけのときの理由。
    early(list) は、表で分かるチェーン店を、地図のサービスの返事より先に受け取る */
export async function findNearby(here, step, signal, early) {
  const chains = (n) => officialNear(here, REACH[n]).catch(() => []);
  const fresh = (n) => { const old = kept.get(`${here.lat},${here.lon},${n}`); return old && Date.now() - old.at < KEEP ? old.list : null; };
  if (step === 0 && !fresh(0)) { // 店の少ない所では、初めから1段広く聞く
    const around = await Promise.race([officialNear(here, REACH[1]).catch(() => null), wait(500)]);
    if (around && around.length < SPARSE) step = 1;
  }
  for (;; step++) {
    let list = fresh(step);
    if (!list) {
      let waiting = true;
      const near = chains(step);
      near.then((found) => { if (waiting && found.length && !signal.aborted) early(found.slice(0, MOST)); });
      try {
        if (navigator.onLine === false) throw failed("offline");
        warm(here);
        list = arrange(await ask(question(here, REACH[step]), signal), here);
      } catch (err) {
        const found = signal.aborted ? [] : await near;
        if (!found.length) throw err;
        return { list: found.slice(0, MOST), step, late: Promise.resolve(), only: err.why };
      } finally { waiting = false; }
      await addOfficial(list);
      list = mergeOfficial(list, await near).slice(0, MOST);
      kept.set(`${here.lat},${here.lon},${step}`, { at: Date.now(), list });
    }
    if (list.length >= ENOUGH || step === REACH.length - 1) return { list, step, late: addBranches(list) };
  }
}

/** 「すぐそば」「120m」「1.4km」 */
export const farText = (m) => (m < 20 ? "すぐそば" : m < 995 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(1)}km`);
