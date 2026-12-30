"""天気を出す場所に使う、市区町村の表 towns.txt を作り直す。

  python3 scripts/make-towns.py

出どころは Wikidata（CC0）。1行に「番号5けた|名前|緯度|経度|よみ」。緯度と経度は、市区町村の代表の地点を 0.01 度に丸めたもの。
市町村が変わったときにだけ動かせばよい。
"""
import csv, io, pathlib, re, urllib.parse, urllib.request

QUERY = """SELECT ?code ?ja (SAMPLE(?c) AS ?loc) (SAMPLE(?end) AS ?gone) (SAMPLE(?k) AS ?kana) WHERE {
  ?m wdt:P429 ?code; rdfs:label ?ja; wdt:P625 ?c. FILTER(LANG(?ja) = "ja") OPTIONAL { ?m wdt:P576 ?end } OPTIONAL { ?m wdt:P1814 ?k }
} GROUP BY ?code ?ja"""


def right(code):
    """6けた目は、打ち間違いを見つけるための数字"""
    if not re.fullmatch(r"\d{6}", code):
        return False
    rest = 11 - sum(int(n) * w for n, w in zip(code, (6, 5, 4, 3, 2))) % 11
    return int(code[5]) == rest % 10


def main():
    url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": QUERY})
    req = urllib.request.Request(url, headers={"Accept": "text/csv", "User-Agent": "towns-table-builder/1.0"})
    rows = csv.DictReader(io.StringIO(urllib.request.urlopen(req, timeout=90).read().decode()))
    towns = {}
    for r in rows:
        code, name = r["code"], re.sub(r"\s*[(（].*", "", r["ja"])
        if r["gone"] or not right(code) or code[2:5] == "000" or not re.search(r"[市区町村]$", name):
            continue
        kana = "".join(chr(ord(c) - 96) if "ァ" <= c <= "ヶ" else c for c in re.sub(r"[\s・]", "", r["kana"]))
        kana = kana if re.fullmatch(r"[ぁ-んー]+", kana) else ""
        lon, lat = map(float, re.findall(r"-?\d+\.?\d*", r["loc"]))
        if 20 < lat < 46 and 122 < lon < 154:
            towns[code[:5]] = f"{code[:5]}|{name}|{lat:.2f}|{lon:.2f}|{kana}"
    out = pathlib.Path(__file__).resolve().parent.parent / "towns.txt"
    out.write_text("\n".join(towns[c] for c in sorted(towns)) + "\n", encoding="utf-8")
    print(f"{len(towns)}件 {out.stat().st_size:,}バイト よみなし {sum(v.endswith('|') for v in towns.values())}件")


main()
