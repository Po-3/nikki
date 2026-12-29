#!/usr/bin/env python3
"""チェーン店の支店名の表（stores/）を作り直す。

元のデータは All The Places（https://www.alltheplaces.xyz/ 、CC0）。各チェーンの公式サイトの店舗一覧を集めたもの。
ここへ入れるのは、店の名前・支店名・位置だけ。電話番号や住所は入れない。

使い方: python3 scripts/make-stores.py 作業用フォルダ
  作業用フォルダに元のデータ（200MBほど）を落とす。終わったら捨ててよい。
"""
import collections, concurrent.futures, json, math, pathlib, re, shutil, sys, unicodedata, urllib.request

HOST = "https://alltheplaces-data.openaddresses.io/runs"
OUT = pathlib.Path(__file__).resolve().parent.parent / "stores"
CELL = 4        # 1度をいくつに分けるか。branches.js の CELL と同じにする
EDGE = 0.002    # 区画の端の店は、隣の区画にも入れる（度）
KINDS = set("""convenience supermarket variety_store chemist pharmacy clothes shoes furniture doityourself wholesale department_store mall
  mobile_phone second_hand photo optician confectionery bakery chocolate gift books anime bicycle car car_parts motorcycle florist electronics toys sports pet
  travel_agency massage dry_cleaning cafe restaurant fast_food pub bar ice_cream karaoke_box fuel car_rental cinema fitness_centre amusement_arcade hotel""".split())
# 公式の店名が「〇〇店」なのに、一覧では「店」が省かれているもの
ADD_TEN = {"seven_eleven_jp", "lawson_jp", "seicomart_jp", "mcdonalds_jp", "my_basket_jp", "burger_king_jp", "create_sd_jp", "hard_off_jp", "yossix_jp", "anytime_fitness_jp"}
# 自販機・ATM・病院・郵便局など、店でないか、支店名を足さなくてよいもの（大きいので落とさない）
SKIP = re.compile("dydo|suntory|aed_|gov_|japan_post|ntt_|_bank_|seventeen_ice|otsuka|enet_|pudo|locker|ecube|park|takarakuji|waterpoint|ucc_|wash_house|kumon|eco_q|_ev_|spacer|magic_machine|smart_exchange")
# 世界共通の名前で集められている、日本の店の多いもの
MORE = {"arcland", "ikea", "lego", "lush", "maruzen_junkudo", "nissan", "origin_toshu", "pandora", "taito", "uniqlo"}
JA = re.compile("[ぁ-んァ-ヶ一-龠]")

def get(path):
    req = urllib.request.Request(f"{HOST}/{path}", headers={"User-Agent": "store-names/1.0"})
    with urllib.request.urlopen(req, timeout=90) as res: return res.read()

def tidy(s):
    s = re.sub(r"\s+", " ", unicodedata.normalize("NFKC", s or "").replace("デイリ-", "デイリー")).strip()
    s = re.sub(r"\s*\([^()]*\)$", "", s)                       # 「（から好し取扱店）」のような添え書き
    s = re.sub(r"^(.店?) (.店?)$", r"\1\2", s)                  # 「日　高」
    return s.split("/")[0].strip() if "店/" in s else s

def split(name, p):
    """支店名の欄が無く「タイトーステーション 新宿店」のように続けて書いてあるものを、店の名前と支店名に分ける"""
    name = tidy(name.replace("株式会社", ""))
    if not name.endswith("店"): return name, ""
    for brand in map(tidy, (p.get("brand:ja"), p.get("name:ja"), p.get("brand"))):
        cut = name.find(brand) + len(brand) if brand and brand in name else 0
        if cut and name[cut:].strip() and " " not in name[cut:].strip(): return name[:cut], name[cut:].strip()
    brand, _, branch = name.rpartition(" ")
    return (brand, branch) if brand else (tidy(p.get("brand:ja") or p.get("brand")), name)

def store(spider, f):
    p, g = f["properties"], f.get("geometry") or {}
    kind = next((p[k] for k in ("shop", "amenity", "tourism", "leisure") if p.get(k)), "")
    if g.get("type") != "Point" or kind not in KINDS: return None
    lon, lat = g["coordinates"]
    if not (20 < lat < 46 and 122 < lon < 154) or p.get("addr:country", "JP") != "JP": return None
    brand, branch = tidy(p.get("brand:ja") if not p.get("name") else p["name"]), tidy(p.get("branch"))
    if not branch and p.get("name"): brand, branch = split(p["name"], p)
    if not brand or not JA.search(branch): return None
    if brand.endswith(branch): brand = brand[:-len(branch)].strip()
    if branch.startswith(brand): branch = branch[len(brand):].strip()
    if not brand or not branch: return None
    if spider in ADD_TEN and not re.search("(店|SS)$", branch): branch += "店"
    return brand, p.get("brand:wikidata", ""), branch, lat, lon

def main(work):
    work.mkdir(parents=True, exist_ok=True)
    run = json.loads(get("latest.json"))["run_id"]
    names = [r["spider"] for r in json.loads(get(f"{run}/stats/_results.json"))["results"] if (r["spider"].endswith("_jp") or r["spider"] in MORE) and r["features"] and not SKIP.search(r["spider"])]
    def load(name):
        path = work / f"{name}.geojson"
        if not path.exists(): path.write_bytes(get(f"{run}/output/{name}.geojson"))
        try: return name, [s for f in json.loads(path.read_bytes())["features"] if (s := store(name, f))]
        except (ValueError, KeyError) as e: print("読めない", name, e); return name, []
    cells, count = collections.defaultdict(lambda: collections.defaultdict(set)), collections.Counter()
    with concurrent.futures.ThreadPoolExecutor(6) as pool:
        for name, stores in pool.map(load, names):
            count[name] = len(stores)
            for brand, wiki, branch, lat, lon in stores:
                for y in {math.floor((lat + d) * CELL) for d in (-EDGE, EDGE)}:
                    for x in {math.floor((lon + d) * CELL) for d in (-EDGE, EDGE)}:
                        cells[y, x][brand, wiki].add((round((lat - y / CELL) * 1e5), round((lon - x / CELL) * 1e5), branch))
    if count["familymart_jp"] < 10000 or count["seven_eleven_jp"] < 15000: sys.exit("コンビニの件数が少なすぎるので、作り直しをやめました")
    shutil.rmtree(OUT, ignore_errors=True); OUT.mkdir()
    for (y, x), brands in cells.items():
        lines = []
        for (brand, wiki), stores in sorted(brands.items()):
            lines.append(f">{brand}\t{wiki}")
            lines += [f"{a}\t{b}\t{branch}" for a, b, branch in sorted(stores)]
        (OUT / f"{y}_{x}.txt").write_text("\n".join(lines) + "\n", encoding="utf8")
    sizes = sorted(p.stat().st_size for p in OUT.iterdir())
    print(run, sum(count.values()), "店", len(sizes), "ファイル", sum(sizes) // 1000, "KB、最大", sizes[-1] // 1000, "KB")

main(pathlib.Path(sys.argv[1]))
