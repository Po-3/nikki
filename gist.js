// 日記を、AI（Claude）で「本日のトピック」の1行にまとめる。日記の文を外へ送るのは、ここだけ（本人の決定）。
// - gist：長押しした1件の文だけを送る
// - gistOfDay：「前の日のトピックを自動で」を使うと決めた端末だけ。その日の日記の文と、直したトピック・自分で書いたトピックの例を送る
// どちらも、日付・記録した時刻・写真は送らない。
// 通り道の Supabase の関数（supabase/functions/nikki-topic）では、文を残さない。
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

let session = async () => ""; // Supabase のログインの札をもらう
export const use = (getSession) => { session = getSession; };

const LONGEST = 40; // 1行に収まりきらない返事は使わない

async function ask(body, stop) {
  const token = await session();
  if (!token) throw new Error("gist: login");
  const res = await fetch(`${SUPABASE_URL}/functions/v1/nikki-topic`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([stop, AbortSignal.timeout(25000)]),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`gist: ${data.error ?? res.status}`);
  const line = String(data.line ?? "").trim().replace(/^「([^「」]*)」$/, "$1").replace(/\s+/g, " ");
  if (typeof data.line !== "string" || [...line].length > LONGEST) throw new Error("gist: まとめになっていません");
  return line;
}

/** まとめた1行。使えないとき（圏外・ログインしていない・関数がまだ無いなど）は投げる */
export async function gist(text, stop) {
  const line = await ask({ text }, stop);
  if (!line) throw new Error("gist: 空の返事");
  return line;
}
/** その日いちばんのことを1行で。トピックと呼べることが無い日は空。fixed は [AIが出した1行, 直したあと] の並び、own は自分で書いたトピック */
export const gistOfDay = (day, { fixed, own }, stop) => ask({ day, fixed, own }, stop);
