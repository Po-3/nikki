// 日記を、AI（Claude）で「本日のトピック」の1行にまとめる。日記の文を外へ送るのは、ここだけ（本人の決定）。
// - gist：長押しした1件の文だけを送る
// - gistOfDay：設定で「前の日のトピックを、自動で入れる」を切っていない端末と、過去の日を押したときだけ。その日の日記の文と、直したトピック・自分で書いたトピックの例、好みのメモを送る
// - learnMemo：トピックを直した日の日記の文と、直す前・直したあとの1行を送り、好みのメモを作る
// どちらも、日付・記録した時刻・写真は送らない。
// 通り道の Supabase の関数（supabase/functions/nikki-topic）では、文を残さない。
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

let session = async () => ""; // Supabase のログインの札をもらう
export const use = (getSession) => { session = getSession; };

const LONGEST = 40; // 1行に収まりきらない返事は使わない

async function post(body, stop, wait = 25000) {
  const token = await session();
  if (!token) throw new Error("gist: login");
  const res = await fetch(`${SUPABASE_URL}/functions/v1/nikki-topic`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([stop, AbortSignal.timeout(wait)]),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`gist: ${data.error ?? res.status}`);
  return data;
}
async function ask(body, stop) {
  const data = await post(body, stop);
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
export const gistOfDay = (day, { fixed, own, memo }, stop) => ask({ day, fixed, own, memo }, stop);
/** 直した日から作った好みのメモ（「- 」の箇条書き）。days は { day: 日記の文, ai: AIの1行, mine: 本人の1行 } の並び */
export async function learnMemo(days, memo, stop) {
  const data = await post({ learn: days, memo }, stop, 70000);
  if (typeof data.memo !== "string" || !data.memo.trim()) throw new Error("gist: メモになっていません");
  return data.memo.trim();
}
