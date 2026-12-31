"""files.js（ファイルごとの指紋の一覧）を作る。版を上げて公開する前に、いちばん最後に動かす。

    python3 scripts/make-files.py          作り直す
    python3 scripts/make-files.py --check  いまのファイルと合っているかだけ見る（合わなければ 1 で終わる）

sw.js は、この一覧と手元の控えを比べ、変わったファイルだけを取り直す。
一覧の版が version.js と違うとき（作り直しを忘れたとき）は、全部を取り直す。
"""
import hashlib
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def mark(data):  # sw.js の print() と同じ作り方にする
    return hashlib.sha256(data).hexdigest()[:16]


def build():
    version = re.search(r'APP_VERSION = "([^"]+)"', (ROOT / "version.js").read_text()).group(1)
    listed = re.search(r"const ASSETS = \[(.*?)\];", (ROOT / "sw.js").read_text(), re.S).group(1)
    prints = {}
    for path in re.findall(r'"(\./[^"]*)"', listed):
        if path != "./files.js":  # 自分の指紋は入れられない。一覧に無いものは、いつも取り直される
            prints[path] = mark((ROOT / ("index.html" if path == "./" else path)).read_bytes())
    stores = hashlib.sha256()
    listed = subprocess.run(["git", "ls-files", "stores"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split("\n")
    for file in sorted(filter(None, listed)):  # 公開するものだけ。iCloud が作る「〜 2.txt」のような写しは数えない
        stores.update(file.encode() + b"\0" + (ROOT / file).read_bytes() + b"\0")
    files = {"version": version, "stores": stores.hexdigest()[:16], "prints": prints}
    return "// scripts/make-files.py が作る。手で直さない\nself.FILES = " + json.dumps(files, indent=2) + ";\n"


made, target = build(), ROOT / "files.js"
if "--check" in sys.argv:
    if not target.exists() or target.read_text() != made:
        sys.exit("files.js が古くなっています。python3 scripts/make-files.py を動かしてください")
    print("files.js は、いまのファイルと合っています")
else:
    target.write_text(made)
    print(f"files.js を作りました（{len(json.loads(made[made.index('{'):-2])['prints'])}ファイル）")
