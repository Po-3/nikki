// 設定の「写真の容量」。この端末とクラウドで使っている量を見せ、端末で使う上限を選ぶ
import { usage, LIMITS, limitMB, limitBytes, setLimit } from "./photos.js";
import { state, cloudUsage, sizeChanged, syncNow } from "./sync.js";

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
  $("storage-state").textContent = `写真${count}枚・${size(bytes)}` + (small ? `\nうち${small}枚は、大きい版をクラウドだけに置いています` : "");
  fill($("storage-bar"), bytes / limitBytes());
  for (const b of $("limits").children) b.setAttribute("aria-pressed", Number(b.dataset.mb) === limitMB());
  $("limit-note").textContent = state.phase === "on"
    ? "上限を超えたら、長く見ていない写真から、大きい版をこの端末から外します。外すのは、クラウドにあると確かめた写真だけです。一覧には今までどおり出て、押すと取り寄せます。"
    : "同期を使っていないので、上限を超えても写真は外しません。同期を始めると、この上限が働きます。";
}

async function renderCloud() {
  $("cloud-state").textContent = "調べています…";
  const bytes = await cloudUsage();
  fill($("cloud-bar"), (bytes ?? 0) / CLOUD_FREE, true);
  $("cloud-state").textContent = bytes == null
    ? (state.phase === "on" ? "いまは調べられませんでした。" : "同期を使っていません。")
    : `写真${size(bytes)}（無料枠は1GB）` + (bytes >= CLOUD_FREE * 0.8 ? "\n無料枠に近づいています。" : "");
}

export function startStorageUi() {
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
  $("open-storage").addEventListener("click", () => {
    $("storage-page").showModal();
    renderLocal().catch(console.error);
    renderCloud();
  });
}

/** 写真を外したり受け取ったりしたあとに呼ぶ */
export const refreshStorage = () => { if ($("settings").open) renderLocal().catch(console.error); };
