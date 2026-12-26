// 設定の「同期」。ログイン → 合言葉 → 同期中、の順に出し分ける
import * as sync from "./sync.js";
import { makePhrase } from "./crypto.js";
import { toKey, formatDate } from "./dates.js";

const $ = (id) => document.getElementById(id);
const { state } = sync;
let toast = () => {};
let byMail = false;      // ログインをメールで行う画面か
let changing = false;    // 合言葉を決め直しているか
let settingPassword = false;

const clock = (ms) => {
  const d = new Date(ms);
  return `${formatDate(toKey(d))} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/** 設定の入口に出す、同期のひとこと */
function renderBrief() {
  const { phase, email, lost, error, running, okAt, pending, waiting } = state;
  const [text, alert] =
    lost ? ["ログインが切れています", true]
    : phase === "setup" ? ["あとは合言葉を決めるだけです", true]
    : phase === "locked" ? ["合言葉を入れてください", true]
    : phase === "loading" ? ["確認しています…", false]
    : phase === "off" ? (email || error ? ["止まっています", true] : ["使っていません", false])
    : state.driveLost ? ["Googleドライブの接続が切れています", true]
    : error && navigator.onLine ? ["同期できていません", true]
    : waiting && !running ? [`送信待ちの日記：${waiting}件`, false]
    : pending && !running ? [`まだ送っていない変更：${pending}件`, false]
    : running || !okAt ? ["同期しています…", false]
    : [`最後に同期：${clock(okAt)}`, false];
  $("sync-brief").textContent = text;
  $("sync-brief").classList.toggle("alert", alert);
  $("settings-dot").hidden = !alert;
  $("open-settings").setAttribute("aria-label", alert ? "設定（同期の確認が必要です）" : "設定");
}

export function renderSync() {
  renderBrief();
  if (!$("sync-page").open) return;
  const { phase } = state;
  const choose = phase === "setup" || (phase === "on" && changing);
  $("sync-login").hidden = phase !== "off" || byMail;
  $("sync-mail").hidden = phase !== "off" || !byMail;
  $("sync-setup").hidden = !choose;
  $("sync-unlock").hidden = phase !== "locked";
  $("sync-password").hidden = !(phase === "on" && settingPassword);
  $("sync-on").hidden = phase !== "on" || changing || settingPassword;
  $("sync-account").hidden = !state.email;
  $("sync-account").textContent = `ログイン中：${state.email}`;
  $("setup-cancel").hidden = !changing;
  $("setup-lead").textContent = changing
    ? "新しい合言葉を決めます。ほかの端末は、今のまま使えます。次に新しい端末を足すときから、この合言葉を使います。"
    : "日記は、この合言葉で読めない形にしてから預けます。ほかの端末で使うときに、同じ合言葉を入れてください。";
  const lines = [];
  if (state.running) lines.push("同期しています…");
  else if (state.okAt) lines.push(`最後に同期：${clock(state.okAt)}`);
  if (state.waiting) lines.push(`送信待ちの日記：${state.waiting}件（つながると、自動で送ります）`);
  else if (state.pending) lines.push(`まだ送っていない変更：${state.pending}件`);
  if (state.photosLeft) lines.push(`写真を同期しています：残り${state.photosLeft}枚`);
  else if (state.photosMissing) lines.push(`まだ届いていない写真：${state.photosMissing}枚（撮った端末で「にっき」を開くと届きます）`);
  if (state.moveLeft) lines.push(`写真をGoogleドライブへ写しています：残り${state.moveLeft}個`);
  if (state.driveLost) lines.push("Googleドライブの接続が切れています。設定の「写真の容量」から、つなぎ直してください。");
  if (state.unreadable) lines.push(`読めないものが${state.unreadable}件ありました。`);
  $("sync-state").textContent = lines.join("\n");
  $("sync-error").textContent = phase === "loading" ? "確認しています…" : state.lost && phase === "off" ? "ログインが切れました。もう一度ログインすると、続きから同期します。" : state.error;
  $("sync-error").hidden = !$("sync-error").textContent;
  $("sync-now").disabled = state.running;
}

/** 押している間は二度押しを防ぎ、失敗したら理由を出す */
async function act(form, work, done) {
  const buttons = [...form.querySelectorAll("button")];
  if (buttons.some((b) => b.disabled)) return;
  buttons.forEach((b) => { b.disabled = true; });
  const failed = await work();
  buttons.forEach((b) => { b.disabled = false; });
  if (failed) toast(failed);
  else done?.();
  renderSync();
}
const onSubmit = (id, work, done) => $(id).addEventListener("submit", (e) => { e.preventDefault(); act($(id), work, done); });

const next = () => toast(state.phase === "on" ? "ログインしました。同期を始めます。" : "ログインしました。次は合言葉です。");

export function startSyncUi(given, hooks) {
  toast = given;
  onSubmit("sync-login", () => sync.signIn($("login-email").value, $("login-password").value), () => { $("login-password").value = ""; next(); });
  $("login-by-mail").addEventListener("click", () => { byMail = true; $("mail-email").value = $("login-email").value; renderSync(); });
  $("login-by-password").addEventListener("click", () => { byMail = false; renderSync(); });
  $("mail-send").addEventListener("click", () => {
    if (!$("mail-email").reportValidity()) return;
    act($("sync-mail"), () => sync.sendMail($("mail-email").value), () => { $("mail-rest").hidden = false; toast("ログイン用のメールを送りました。"); });
  });
  onSubmit("sync-mail", () => $("mail-link").value.trim() ? sync.signInWithLink($("mail-link").value) : "メールのリンクを貼り付けてください。",
    () => { $("mail-link").value = ""; $("mail-rest").hidden = true; byMail = false; next(); });

  $("phrase-make").addEventListener("click", () => { $("phrase-new").value = makePhrase(); $("phrase-kept").checked = false; });
  $("phrase-copy").addEventListener("click", () => {
    if (!$("phrase-new").value) return toast("先に合言葉を入れてください。");
    navigator.clipboard.writeText($("phrase-new").value).then(() => toast("コピーしました。パスワード管理アプリなどに貼り付けてください。"), () => toast("コピーできませんでした。書き写してください。"));
  });
  const closeSetup = () => { changing = false; $("phrase-new").value = ""; $("phrase-kept").checked = false; };
  onSubmit("sync-setup", async () => {
    if (!$("phrase-kept").checked) return "合言葉を控えたら、印を付けてください。";
    return changing ? sync.changePhrase($("phrase-new").value) : sync.setup($("phrase-new").value);
  }, () => { toast(changing ? "合言葉を変えました。" : "合言葉を決めました。同期を始めます。"); closeSetup(); });
  $("setup-cancel").addEventListener("click", () => { closeSetup(); renderSync(); });

  onSubmit("sync-unlock", () => sync.unlock($("phrase-old").value), () => { $("phrase-old").value = ""; toast("合いました。同期を始めます。"); });
  const wipe = () => {
    if (!confirm("クラウドに預けた日記と写真を、すべて消します。元に戻せません。\n\nこの端末の中の日記は残ります。よろしいですか？")) return;
    act($("sync-box"), sync.deleteCloud, () => toast("クラウドの日記を消して、ログアウトしました。"));
  };
  $("phrase-forgot").addEventListener("click", () => {
    alert("合言葉は、どこにも保存していないので調べられません。\n\n同期できている端末が残っていれば、その端末の「合言葉を変える」で決め直せます。\n\nどの端末にも残っていないときは、クラウドの日記を消して、はじめからやり直すことになります。");
  });
  $("unlock-wipe").addEventListener("click", wipe);
  $("cloud-delete").addEventListener("click", wipe);

  $("sync-now").addEventListener("click", async () => { if (await sync.syncNow()) toast("同期しました。"); });
  $("phrase-change").addEventListener("click", () => { changing = true; renderSync(); });
  $("password-change").addEventListener("click", () => { settingPassword = true; renderSync(); });
  $("password-cancel").addEventListener("click", () => { settingPassword = false; $("password-new").value = ""; renderSync(); });
  onSubmit("sync-password", () => sync.setPassword($("password-new").value), () => { settingPassword = false; $("password-new").value = ""; toast("パスワードを決めました。"); });
  for (const b of document.querySelectorAll("[data-logout]")) b.addEventListener("click", () => {
    if (confirm("この端末の同期を止めて、ログアウトします。日記は、この端末にもクラウドにも残ります。")) act($("sync-box"), sync.signOut, () => toast("ログアウトしました。"));
  });

  let warned = false;
  return sync.start({
    ...hooks,
    changed() {
      renderSync();
      hooks.changed();
      if (state.lost && !warned) { warned = true; toast("同期のログインが切れました。", "ログインする", hooks.open); }
      if (!state.lost) warned = false;
    },
  });
}
