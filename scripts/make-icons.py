# アイコン（開いた本）と、Android の「書く」のアイコン（鉛筆）を作る。 python3 scripts/make-icons.py
# 座標は 100×100。絵は中央の直径80の円に収める（Android がどの形に切り抜いても欠けないように）
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")
S = 2048
INK, PAPER = "#33312e", "#ffffff"
img = Image.new("RGB", (S, S), PAPER)
d = ImageDraw.Draw(img)


def curve(p0, p1, p2, p3, n=400):
    for i in range(n + 1):
        t = i / n
        yield tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * e
                    for a, b, c, e in zip(p0, p1, p2, p3))


def line(p0, p1):
    return curve(p0, p0, p1, p1, 800)


def stroke(points, width):
    r = width / 2
    for x, y in points:
        d.ellipse([(x - r) * S / 100, (y - r) * S / 100, (x + r) * S / 100, (y + r) * S / 100], fill=INK)


for part in (
    curve((50, 36), (43, 30.5), (34, 29.5), (24.5, 31)), line((24.5, 31), (24.5, 68)),
    curve((24.5, 68), (34, 66.5), (43, 67.5), (50, 73)), curve((50, 73), (57, 67.5), (66, 66.5), (75.5, 68)),
    line((75.5, 68), (75.5, 31)), curve((75.5, 31), (66, 29.5), (57, 30.5), (50, 36)), line((50, 36.5), (50, 72)),
):
    stroke(part, 4)
stroke(curve((32.5, 42.5), (36, 42.3), (39, 42.8), (42, 44)), 3.4)
stroke(curve((32.5, 51.5), (36, 51.3), (39, 51.8), (42, 53)), 3.4)

for size in (180, 192, 512):
    img.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, f"icon-{size}.png"), optimize=True)

# 「書く」（鉛筆と、書いている線）。ホーム画面では小さく置かれることがあるので、本の絵より太めにする
img = Image.new("RGB", (S, S), PAPER)
d = ImageDraw.Draw(img)
for part in (
    line((29, 71), (32, 57.5)), line((32, 57.5), (59.5, 30)), curve((59.5, 30), (62, 27.5), (66, 27.5), (68.5, 30)),
    line((68.5, 30), (70, 31.5)), curve((70, 31.5), (72.5, 34), (72.5, 38), (70, 40.5)), line((70, 40.5), (42.5, 68)), line((42.5, 68), (29, 71)),
    line((54, 35.5), (64.5, 46)), line((53, 72), (72, 72)),
):
    stroke(part, 5)

for size in (96, 192):
    img.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, f"write-{size}.png"), optimize=True)
