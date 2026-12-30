// 設定の「写真の容量」。この端末とクラウドで使っている量を見せ、端末で使う上限を選ぶ
import { usage, LIMITS, limitMB, limitBytes, setLimit } from "./photos.js";
import { state, cloudUsage, clearOld, sizeChanged, syncNow } from "./sync.js";
import * as drive from "./drive.js";

const $ = (id) => document.getElementById(id);
const CLOUD_FREE = 1e9; // Supabase の無料枠
const size = (bytes) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)}GB` : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)}MB`;

function fill(bar, part, warn = false) {
  bar.style.width = `${Math.min(100, part * 100)}%`;
  bar.classList.toggle("near", warn && part >= 0.8);
}

async function renderLocal() {
  const { count, bytes, small } = await usage();
  $("storage-brief").textContent = `この端末：${size(bytes)}（上限${limitMB()}MB）`;
  $("storage-state").textContent = `写真${count}枚・${size(bytes)}` + (small ? `\nうち${small}枚は、大きい版をクラウドだけに置いています` : "")
    + (state.fullLost ? `\n${state.fullLost}枚は、大きい版がクラウドにも見つかりません。写真の入った控えを読み込むと戻せます` : "");
  fill($("storage-bar"), bytes / limitBytes());
  for (const b of $("limits").children) b.setAttribute("aria-pressed", Number(b.dataset.mb) === limitMB());
  $("limit-note").textContent = state.phase === "on"
    ? "上限を超えたら、長く見ていない写真から、大きい版をこの端末から外します。外すのは、クラウドにあると確かめた写真だけで、この30日に入れた写真は外しません。一覧には今までどおり出て、押すと取り寄せます。"
    : "同期を使っていないので、上限を超えても写真は外しません。同期を始めると、この上限が働きます。";
}

async function renderCloud() {
  $("cloud-state").textContent = "調べています…";
  cloud = await cloudUsage();
  const old = cloud?.old ?? 0;
  if (!cloud) {
    fill($("cloud-bar"), 0);
    $("cloud-state").textContent = state.phase === "on" ? "いまは調べられませんでした。" : "同期を使っていません。";
  } else if (cloud.drive == null) {
    fill($("cloud-bar"), old / CLOUD_FREE, true);
    $("cloud-state").textContent = `写真${size(old)}（無料枠は1GB）` + (old >= CLOUD_FREE * 0.8 ? "\n無料枠に近づいています。" : "");
  } else {
    const { limit, used } = cloud.space;
    fill($("cloud-bar"), limit ? used / limit : 0, true);
    $("cloud-state").textContent = `Googleドライブ：写真${size(cloud.drive)}`
      + (limit ? `\nGoogle全体の空き：${size(Math.max(0, limit - used))}（${size(limit)}のうち。Gmailなどと共用）` : "")
      + (old ? `\n前の置き場所：${size(old)}` : "");
  }
  renderDrive();
}

let cloud = null; // さいごに調べた、クラウドの使用量
/** 写真の置き場所の説明とボタン */
export function renderDrive() {
  $("drive-box").hidden = !drive.available || state.phase !== "on" || !cloud;
  if ($("drive-box").hidden || !$("storage-page").open) return;
  const on = cloud.drive != null && !state.driveLost;
  const moving = on && (state.moveLeft > 0 || !cloud.copied);
  $("drive-lead").textContent = state.driveLost ? "Googleドライブとの接続が切れています。つなぎ直すまで、新しい写真は前の置き場所に預けます。写真はなくなりません。"
    : !on ? "写真を、自分のGoogleドライブに置けます（無料は15GBまで。Gmailなどと共用）。今までどおり、読めない形にしてから預けます。つなぐのは1台だけで、ほかの端末にも効きます。"
    : moving ? `写真をGoogleドライブへ写しています${state.moveLeft ? `：残り${state.moveLeft}個` : ""}。終わるまで、ときどきこのアプリを開いてください。`
    : cloud.old ? "すべての写真を写し、中身が同じことを確かめました。ほかの端末も新しい版にして、写真が見えることを確かめたら、前の置き場所を空にできます。"
    : "写真は、Googleドライブの「にっきの写真」に入っています。このフォルダは消さないでください。";
  $("drive-connect").hidden = on;
  $("drive-connect").textContent = state.driveLost ? "Googleドライブにつなぎ直す" : "Googleドライブにつなぐ";
  $("drive-clear").hidden = !on || moving || !cloud.old;
}

/** 同期の様子が変わったとき。写し終えたら調べ直す */
let wasMoving = false;
export function driveChanged() {
  if (!$("storage-page").open) return;
  if (wasMoving && !state.moveLeft && !state.running) renderCloud().catch(console.error);
  wasMoving = state.moveLeft > 0;
  renderDrive();
}

export function openStorage() {
  if (!$("storage-page").open) $("storage-page").showModal();
  renderLocal().catch(console.error);
  renderCloud().catch(console.error);
}

export function startStorageUi(toast) {
  $("drive-connect").addEventListener("click", () => drive.goConnect().catch((e) => { console.error(e); toast("Googleの画面を開けませんでした。"); }));
  $("drive-clear").addEventListener("click", async () => {
    if (!confirm("前の置き場所（Supabase）にある写真を消します。元に戻せません。\n\nGoogleドライブに同じ写真があることを、1つずつ確かめてから消します。\n\nほかの端末も新しい版になっていますか？古い版のままだと、写真が見えなくなります。")) return;
    $("drive-clear").disabled = true;
    const failed = await clearOld();
    $("drive-clear").disabled = false;
    toast(failed || "前の置き場所を空にしました。");
    renderCloud().catch(console.error);
  });
  $("limits").append(...LIMITS.map((mb) => {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.mb = mb;
    b.textContent = `${mb}MB`;
    b.addEventListener("click", async () => {
      setLimit(mb);
      sizeChanged();
      renderLocal().catch(console.error);
      await syncNow();
    });
    return b;
  }));
  $("open-settings").addEventListener("click", () => renderLocal().catch(console.error));
  $("open-storage").addEventListener("click", openStorage);
}

/** 写真を外したり受け取ったりしたあとに呼ぶ */
export const refreshStorage = () => { if ($("settings").open) renderLocal().catch(console.error); };
