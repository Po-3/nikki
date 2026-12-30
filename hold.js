// 長押し。スマホでは押し続けたとき、パソコンでは右クリックでも同じように働く

const HOLD = 500; // これだけ押し続けたら長押しとみなす（ミリ秒）
const SLACK = 10; // 指がこれより動いたら、長押しではなくスクロール

/** selector に当てはまるものを長押ししたら fn(要素) を呼ぶ。except に当てはまる所では何もしない。touch なら、指やペンのときだけ（パソコンの右クリックや、文字を選ぶ動きはそのまま） */
export function onHold(selector, fn, { except, touch } = {}) {
  let timer = 0;
  let start = null;
  let swallow = false; // 長押しのあと、指を離したときの「押した」を無視するか
  const stop = () => { clearTimeout(timer); start = null; };

  document.addEventListener("pointerdown", (e) => {
    stop();
    swallow = false;
    const target = e.target.closest(selector);
    if (!target || !e.isPrimary || e.button || (except && e.target.closest(except)) || (touch && e.pointerType === "mouse")) return;
    start = { x: e.clientX, y: e.clientY };
    timer = setTimeout(() => { stop(); swallow = true; fn(target); }, HOLD);
  }, true);
  document.addEventListener("pointermove", (e) => {
    if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > SLACK) stop();
  }, true);
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, stop, true);

  // Android は長押しでもこれが起きる。ブラウザの「画像を保存」などのメニューは出さない
  document.addEventListener("contextmenu", (e) => {
    const target = e.target.closest(selector);
    if (!target || ((except || touch) && !start && !swallow)) return;
    e.preventDefault();
    if (swallow) return; // もう長押しとして扱った
    swallow = !!start;
    stop();
    fn(target);
  }, true);
  document.addEventListener("click", (e) => {
    if (!swallow || !e.detail) return; // キーボードで押したもの（detail が 0）は通す
    swallow = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
}
