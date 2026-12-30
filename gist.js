// 長押しした日記1件を、AI（Claude）で1行にまとめる。
// 日記の文を外へ送るのは、ここだけ（2026-12-30 本人の決定）。送るのは長押しした1件の文だけで、日付・時刻・写真・ほかの日記は送らない。
// 通り道の Supabase の関数（supabase/functions/nikki-topic）では、文を残さない。
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

let session = async () => ""; // Supabase のログインの札をもらう
export const use = (getSession) => { session = getSession; };

const LONGEST = 40; // 1行に収まりきらない返事は使わない

/** まとめた1行。使えないとき（圏外・ログインしていない・関数がまだ無いなど）は投げる */
export async function gist(text, stop) {
  const token = await session();
  if (!token) throw new Error("gist: login");
  const res = await fetch(`${SUPABASE_URL}/functions/v1/nikki-topic`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, apikey: SUPABASE_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
    signal: AbortSignal.any([stop, AbortSignal.timeout(25000)]),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`gist: ${data.error ?? res.status}`);
  const line = String(data.line ?? "").trim().replace(/^「([^「」]*)」$/, "$1").replace(/\s+/g, " ");
  if (!line || [...line].length > LONGEST) throw new Error("gist: まとめになっていません");
  return line;
}
