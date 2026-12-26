// 日記の暗号化。鍵は端末で乱数から作り、合言葉で包んだものだけをクラウドに預ける。
// 合言葉も、日記の鍵そのものも、端末の外へは送らない。
const ROUNDS = 600000;
const text = new TextEncoder();
const untext = new TextDecoder();
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

export const toBase64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};
export const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** 打ち方の違い（全角・半角、大文字・小文字、空白、つなぎの線）で合わなくならないようにそろえる */
export const tidyPhrase = (s) => s.normalize("NFKC").toLowerCase().replace(/[\s\-‐‑–—ー]/g, "");

/** 弱すぎる合言葉なら、その理由を返す */
export function weakPhrase(phrase) {
  const p = tidyPhrase(phrase);
  if ([...p].length < 10) return "合言葉は10文字以上にしてください。";
  if (new Set(p).size < 5) return "同じ文字の繰り返しは避けてください。";
  if (/^\d+$/.test(p) && p.length < 16) return "数字だけなら16文字以上にしてください。";
  return "";
}

export function makePhrase() {
  const letters = "abcdefghjkmnpqrstuvwxyz23456789"; // 見間違えやすい i l o 0 1 は使わない
  const picked = [];
  while (picked.length < 20) for (const b of random(32)) if (b < 248 && picked.length < 20) picked.push(letters[b % 31]);
  return picked.join("").replace(/(.{4})(?=.)/g, "$1-");
}

async function phraseKey(phrase, salt, rounds) {
  const base = await crypto.subtle.importKey("raw", text.encode(tidyPhrase(phrase)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const makeMaster = () => random(32);

export async function sealMaster(master, phrase) {
  const salt = random(16), iv = random(12);
  const key = await phraseKey(phrase, salt, ROUNDS);
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode("nikki-key-1") }, key, master);
  return { v: 1, rounds: ROUNDS, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/** 合言葉が違えば null */
export async function openMaster(sealed, phrase) {
  if (sealed?.v !== 1) throw new Error("unknown key format");
  const key = await phraseKey(phrase, fromBase64(sealed.salt), sealed.rounds);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(sealed.iv), additionalData: text.encode("nikki-key-1") }, key, fromBase64(sealed.data)));
  } catch {
    return null;
  }
}

/** 鍵から、中身を隠す用と、id を隠す用の2つを作る */
export async function useMaster(master) {
  const base = await crypto.subtle.importKey("raw", master, "HKDF", false, ["deriveKey"]);
  const from = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: text.encode(info) });
  return {
    aes: await crypto.subtle.deriveKey(from("nikki-data-1"), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
    mac: await crypto.subtle.deriveKey(from("nikki-id-1"), base, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]),
  };
}

/** id には日付が入っていることがあるので、そのままは送らない */
export async function hideId(keys, id) {
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", keys.mac, text.encode(id)));
  return toBase64(mac).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** label は置き場所の名前。別の行の中身と入れ替えられても気づけるように、一緒に封をする */
export async function encryptBytes(keys, label, bytes) {
  const iv = random(12);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(label) }, keys.aes, bytes));
  const out = new Uint8Array(12 + data.length);
  out.set(iv);
  out.set(data, 12);
  return out;
}
export const decryptBytes = async (keys, label, bytes) => new Uint8Array(await crypto.subtle.decrypt(
  { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: text.encode(label) }, keys.aes, bytes.subarray(12)));

export const encryptItem = async (keys, label, item) => toBase64(await encryptBytes(keys, label, text.encode(JSON.stringify(item))));
export const decryptItem = async (keys, label, data) => JSON.parse(untext.decode(await decryptBytes(keys, label, fromBase64(data))));
