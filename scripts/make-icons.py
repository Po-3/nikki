# アイコンを作る。 python3 scripts/make-icons.py
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "icons")
S = 2048
img = Image.new("RGB", (S, S), "#f6ecd9")
d = ImageDraw.Draw(img)
u = S / 100
box = lambda x0, y0, x1, y1: [x0 * u, y0 * u, x1 * u, y1 * u]
d.ellipse(box(23, 25, 41, 43), fill="#eebf69")            # 日付の丸
d.rounded_rectangle(box(46, 25, 78, 43), 6 * u, fill="#ffffff")
d.rounded_rectangle(box(23, 49, 78, 75), 7 * u, fill="#ffffff")
d.rounded_rectangle(box(31, 57, 70, 60.4), 1.7 * u, fill="#5b4f40")
d.rounded_rectangle(box(31, 64.4, 57, 67.8), 1.7 * u, fill="#5b4f40")
d.rounded_rectangle(box(53, 32.3, 71, 35.7), 1.7 * u, fill="#5b4f40")
for size in (180, 192, 512):
    img.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, f"icon-{size}.png"), optimize=True)
