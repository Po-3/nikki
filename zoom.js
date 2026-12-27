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

const TURN = 10;    // これだけ動いたら、縦か横かを決める（px）
const FAR = 110;    // ここまで下げて離したら閉じる（px）
const FAST = 0.35;  // すばやく払ったときは、短くても閉じる（px/ミリ秒）
const SETTLE = 200; // 閉じる・戻る動きの長さ（ミリ秒）

/** 下へ払って閉じる。写真は指についてきて、後ろの画面が透けて見える。拡大しているときは働かない */
export function pullToClose(viewer, track) {
  let from = null;     // 触り始めた所
  let pulling = false; // 下へ引いている途中か
  let trail = [];      // 直前の動き（離したときの速さを測る）
  let timer = 0;

  const draw = (x, y) => {
    const pull = y > 0 ? Math.min(1, y / track.clientHeight) : 0; // 閉じたあとは高さが 0 なので、割らない
    track.style.transform = y || x ? `translate(${x}px, ${y}px) scale(${1 - pull * 0.35})` : "";
    viewer.style.setProperty("--pull", pull);
  };
  const clear = () => {
    clearTimeout(timer);
    from = null;
    pulling = false;
    viewer.classList.remove("settling");
    draw(0, 0);
  };
  const settle = (x, y, then) => {
    from = null;
    pulling = false;
    viewer.classList.add("settling");
    draw(x, y);
    timer = setTimeout(() => { then?.(); clear(); }, SETTLE);
  };

  viewer.addEventListener("touchstart", (e) => {
    if (viewer.classList.contains("settling")) return;
    if (e.touches.length > 1 || track.classList.contains("zoomed")) return clear(); // 2本指は拡大
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    trail = [];
  }, { passive: true });
  viewer.addEventListener("touchmove", (e) => {
    if (!from || e.touches.length > 1) return;
    const x = e.touches[0].clientX - from.x, y = e.touches[0].clientY - from.y;
    if (!pulling) {
      if (Math.hypot(x, y) < TURN) return;
      if (y < Math.abs(x) * 1.2) { from = null; return; } // 横へめくる、または上への動き
      pulling = true;
    }
    if (e.cancelable) e.preventDefault();
    trail = [...trail.filter((p) => e.timeStamp - p.t < 100), { t: e.timeStamp, y }];
    draw(x, Math.max(0, y));
  }, { passive: false });
  viewer.addEventListener("touchend", (e) => {
    if (!pulling) { from = null; return; }
    const x = e.changedTouches[0].clientX - from.x, y = e.changedTouches[0].clientY - from.y;
    const first = trail[0];
    const speed = first && e.timeStamp > first.t ? (y - first.y) / (e.timeStamp - first.t) : 0;
    // 引いてから上へ戻したときは、やめたとみなす
    if (speed > -0.1 && (y > FAR || (speed > FAST && y > 30))) settle(x, track.clientHeight, () => viewer.close());
    else settle(0, 0);
  });
  viewer.addEventListener("touchcancel", () => { if (pulling) settle(0, 0); from = null; });
  viewer.addEventListener("close", clear);
}

const STEP = 1.36; // 指の間がこの倍率だけ変わったら、次の大きさへ

/**
 * 一覧を2本指でつまむ・広げると、並べる大きさを1段ずつ変える（写真アプリの一覧と同じ）。
 * list は指に合わせて少し伸び縮みする。next(向き, 位置) は1段変えて、変えられたら true を返す（位置が無いときは、変えられるかを答えるだけ）
 */
export function pinchSteps(box, list, { usable, next }) {
  let gap = 0; // いまの大きさになったときの、指の間の長さ
  let at = null;
  const read = ({ touches: [a, b] }) => ({
    gap: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
    at: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
  });
  const hold = () => {
    list.style.transition = list.style.transform = "";
    const r = list.getBoundingClientRect();
    list.style.transformOrigin = `${at.x - r.left}px ${at.y - r.top}px`;
  };
  const release = () => {
    if (!gap) return;
    gap = 0;
    list.style.transition = "transform .2s ease-out";
    list.style.transform = "";
  };

  box.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 2 || !usable()) return release();
    ({ gap, at } = read(e));
    hold();
  }, { passive: true });
  box.addEventListener("touchmove", (e) => {
    if (!gap || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault();
    const now = read(e), ratio = now.gap / gap, way = ratio > 1 ? 1 : -1;
    if ((ratio > STEP || ratio < 1 / STEP) && next(way, at)) {
      gap = now.gap;
      hold();
      return;
    }
    list.style.transform = `scale(${ratio ** (next(way) ? 0.5 : 0.15)})`; // これ以上変えられない向きは、少しだけ動く
  }, { passive: false });
  for (const type of ["touchend", "touchcancel"]) box.addEventListener(type, release);

  // パソコンのトラックパッドでは、つまむ操作が ctrl つきの wheel で届く
  let sum = 0, rest = 0;
  box.addEventListener("wheel", (e) => {
    if (!e.ctrlKey || !usable()) return;
    e.preventDefault();
    if (e.timeStamp < rest) return;
    sum += e.deltaY;
    if (Math.abs(sum) < 30) return;
    next(sum > 0 ? -1 : 1, { x: e.clientX, y: e.clientY });
    sum = 0;
    rest = e.timeStamp + 400;
  }, { passive: false });
}
