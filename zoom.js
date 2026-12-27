// 写真を2本指で拡大し、拡大中は1本指で動かす。
// 画面ごとの拡大（ブラウザの機能）は使わない。写真を閉じたあとも残り、日記の画面がずれて上が隠れるため
const MAX = 6;

/** track: 写真を横に並べた枠。戻り値を呼ぶと、元の大きさに戻る */
export function photoZoom(track) {
  let img = null, scale = 1, x = 0, y = 0, last = null;

  const reset = () => {
    if (img) img.style.transform = "";
    track.classList.remove("zoomed");
    img = last = null;
    scale = 1;
    x = y = 0;
  };
  /** 写真の端が画面の内側へ入りすぎない位置。画面より小さい向きは中央 */
  const keepIn = (at, frame, size) => {
    const edge = (frame - size) / 2;
    return size * scale <= frame ? (frame - frame * scale) / 2 : Math.min(-edge * scale, Math.max(frame - (edge + size) * scale, at));
  };
  const draw = () => {
    const w = track.clientWidth, h = track.clientHeight;
    const fit = Math.min(w / (img.naturalWidth || w), h / (img.naturalHeight || h));
    x = keepIn(x, w, (img.naturalWidth || w) * fit);
    y = keepIn(y, h, (img.naturalHeight || h) * fit);
    img.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };
  /** 指の真ん中の位置と、2本の間の長さ */
  const read = ({ touches: [a, b] }) => {
    const box = track.getBoundingClientRect();
    return b
      ? { n: 2, x: (a.clientX + b.clientX) / 2 - box.left, y: (a.clientY + b.clientY) / 2 - box.top, gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1 }
      : { n: 1, x: a.clientX - box.left, y: a.clientY - box.top };
  };

  track.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2 && !img) {
      img = track.children[Math.round(track.scrollLeft / track.clientWidth)] ?? null;
      if (img) track.classList.add("zoomed");
    }
    if (!img) return;
    if (e.cancelable) e.preventDefault();
    last = read(e);
  }, { passive: false });
  track.addEventListener("touchmove", (e) => {
    if (!img) return;
    if (e.cancelable) e.preventDefault();
    const now = read(e);
    if (last?.n === now.n) {
      const next = now.n === 2 ? Math.min(MAX, Math.max(1, scale * now.gap / last.gap)) : scale;
      // 指の下にある所が、指についてくるように
      x = now.x - (last.x - x) * next / scale;
      y = now.y - (last.y - y) * next / scale;
      scale = next;
      draw();
    }
    last = now;
  }, { passive: false });
  const lift = (e) => {
    if (!img) return;
    if (e.touches.length) last = read(e);
    else if (scale < 1.05) reset(); // ほぼ元の大きさなら戻し、横へめくれるようにする
    else last = null;
  };
  track.addEventListener("touchend", lift);
  track.addEventListener("touchcancel", lift);
  addEventListener("resize", reset);
  return reset;
}
