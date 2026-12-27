// 書いていた文が消えてしまったときに、消える前の文へ戻せるようにする。
// ふつうに直しているときは何も出さず、まとまった量が急に減ったときだけ「元に戻す」を出す

/** 押しても入力欄から外れず、キーボードが閉じないボタンにする。iPhone は mousedown、Android は pointerdown で止まる */
export function keepKeyboard(...buttons) {
  for (const b of buttons) for (const type of ["pointerdown", "mousedown"]) b.addEventListener(type, (e) => e.preventDefault());
}

const BIG = 15; // これだけ減ったら「消えた」とみなす文字数

/** 前の文から大きく減ったか。半分より多く残っていれば、ただの書き直しとみなす */
export const isLost = (before, now) => before.length - now.length >= BIG && now.length <= before.length / 2;

/** 前の文から一部を消しただけか（書き足し・書き換えではないか） */
function onlyDeleted(before, now) {
  if (now.length >= before.length) return false;
  let head = 0, tail = 0;
  while (head < now.length && before[head] === now[head]) head++;
  while (tail < now.length - head && before.at(-1 - tail) === now.at(-1 - tail)) tail++;
  return head + tail === now.length;
}

const read = (key) => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
const write = (key, text) => { try { if (text) localStorage.setItem(key, text); else localStorage.removeItem(key); } catch { /* 開いている間だけ戻せる */ } };

/**
 * area の文を見張り、消えたら bar に「元に戻す」を出す。key があれば、アプリが終わっても戻せる。
 * 文章を書き換えたとき（開いたとき・送ったとき）は、返り値の start(文) を呼ぶ
 */
export function guard(area, bar, key) {
  let last = area.value;    // ひとつ前の文
  let longest = last;       // 続けて消し始める前の文
  let lost = key ? read(key) : "";
  const render = () => {
    bar.hidden = !lost;
    if (lost) bar.querySelector("span").textContent = `消えた文「${lost.replace(/\s+/g, " ").trim().slice(0, 40)}」`;
  };
  const keep = (text) => { lost = text; if (key) write(key, lost); render(); };
  area.addEventListener("input", () => {
    const now = area.value;
    if (isLost(longest, now)) {
      // 続けて何度も消したときは、いちばん長いものを残す
      if (longest.length > lost.length) keep(longest);
      longest = now;
    } else if (!onlyDeleted(last, now)) longest = now;
    last = now;
    if (lost && now.includes(lost)) keep(""); // 端末の「元に戻す」などで戻った
  });
  const [back, close] = bar.querySelectorAll("button");
  keepKeyboard(back, close);
  back.addEventListener("click", () => {
    // 消えたあとに書いた分も失わないよう、後ろへつなげる
    const now = area.value.trim();
    area.value = now && !lost.includes(now) ? `${lost.trimEnd()}\n${now}` : lost;
    last = longest = area.value;
    keep("");
    area.dispatchEvent(new Event("input", { bubbles: true }));
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  });
  close.addEventListener("click", () => keep(""));
  render();
  return {
    start(text, { forget = true } = {}) { last = longest = text; if (forget) keep(""); },
  };
}
