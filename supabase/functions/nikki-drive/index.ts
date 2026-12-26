// 「にっき」の写真を置く Google ドライブに、短い時間だけ使える鍵を出す関数。
//
// 置き方: Supabase のダッシュボード → Edge Functions → 「nikki-drive」という名前で作り、この内容を貼り付ける。
// 要るもの: Secrets に GOOGLE_CLIENT_ID と GOOGLE_CLIENT_SECRET。表は supabase/nikki_drive.sql で作る。
//
// 写真そのものはここを通らない（端末とドライブが直接やりとりする）。扱うのは鍵だけ。
const env = (name: string) => Deno.env.get(name) ?? "";
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: HEADERS });
const SCOPE = "https://www.googleapis.com/auth/drive.file";

function serverKey() {
  try {
    const keys = JSON.parse(env("SUPABASE_SECRET_KEYS"));
    if (keys.default) return keys.default as string;
  } catch { /* 前の形の鍵を使う */ }
  return env("SUPABASE_SERVICE_ROLE_KEY");
}

async function table(method: string, query: string, body?: unknown) {
  const key = serverKey();
  const res = await fetch(`${env("SUPABASE_URL")}/rest/v1/nikki_drive${query}`, {
    method,
    headers: {
      apikey: key,
      ...(key.startsWith("eyJ") && { Authorization: `Bearer ${key}` }),
      "Content-Type": "application/json",
      Prefer: method === "POST" ? "resolution=merge-duplicates,return=minimal" : "return=minimal",
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`table ${method} ${res.status}`);
  return method === "GET" ? await res.json() : null;
}

/** ログインしている本人の id。本人と確かめられなければ空 */
async function whoIs(req: Request) {
  const res = await fetch(`${env("SUPABASE_URL")}/auth/v1/user`, {
    headers: { apikey: serverKey(), Authorization: req.headers.get("Authorization") ?? "" },
  });
  if (res.status >= 500) throw new Error(`user ${res.status}`);
  return res.ok ? ((await res.json()).id as string) ?? "" : "";
}

async function google(params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env("GOOGLE_CLIENT_ID"), client_secret: env("GOOGLE_CLIENT_SECRET"), ...params }),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  if (req.method !== "POST") return reply(405, { error: "method" });
  try {
    const uid = await whoIs(req);
    if (!uid) return reply(401, { error: "login" });
    const { action, code, verifier, redirect } = await req.json();
    const mine = `?user_id=eq.${uid}`;

    if (action === "connect") {
      const { ok, data } = await google({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect });
      if (!ok) return reply(400, { error: data.error ?? "google" });
      if (!String(data.scope ?? "").split(" ").includes(SCOPE)) return reply(400, { error: "scope" });
      if (!data.refresh_token) return reply(400, { error: "no_refresh_token" });
      await table("POST", "?on_conflict=user_id", { user_id: uid, refresh_token: data.refresh_token, updated_at: new Date().toISOString() });
      return reply(200, { linked: true, token: data.access_token, seconds: data.expires_in });
    }

    if (action === "token") {
      const [row] = await table("GET", `${mine}&select=refresh_token`);
      if (!row) return reply(200, { linked: false });
      const { ok, status, data } = await google({ grant_type: "refresh_token", refresh_token: row.refresh_token });
      if (ok) return reply(200, { linked: true, token: data.access_token, seconds: data.expires_in });
      // 本人が Google の画面で接続を外したときなど。もう一度つなぐまで使えない
      if (data.error === "invalid_grant") return reply(200, { linked: false, lost: true });
      return reply(502, { error: data.error ?? `google ${status}` });
    }

    if (action === "disconnect") {
      const [row] = await table("GET", `${mine}&select=refresh_token`);
      if (row) {
        await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token: row.refresh_token }) }).catch(() => {});
        await table("DELETE", mine);
      }
      return reply(200, { linked: false });
    }
    return reply(400, { error: "action" });
  } catch (e) {
    console.error(e instanceof Error ? e.message : "error"); // 鍵や中身は記録に残さない
    return reply(500, { error: "server" });
  }
});
