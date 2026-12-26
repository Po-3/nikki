// アプリ本体では使わない。取り込み用の控えを作るときに、手元で使う道具。
// LINE の「トーク履歴を送信」で出来るテキストを読む。
// スマホ版は「時刻<タブ>名前<タブ>本文」、パソコン版は「時刻 名前 本文」（空白区切り）。
import { isDateKey } from "../dates.js";

const TIME = "(?:(午前|午後|AM|PM)\\s?)?(\\d{1,2}):(\\d{2})(?:\\s?(AM|PM))?";
const TAB_LINE = new RegExp(`^${TIME}\\t(.*)$`, "i");
const SPACE_LINE = new RegExp(`^${TIME} (.+)$`, "i");
const DATE_LINE = /^(\d{4})[./](\d{1,2})[./](\d{1,2})\s*(?:[(（][^)）]{1,4}[)）]|\S{1,2}曜日|[A-Z][a-z]+)?$/;

const PHOTO = /^\[(写真|動画|アルバム|Photo|Video|Album)\]/i;
const NOT_WORDS = /^\[[^\]\n]{1,12}\]$|^☎|メッセージの送信を取り消しました。?$/;

// パソコン版は [ ] を付けず「画像」とだけ書く。案内も、本人の発言と同じ形で並ぶ
const PLAIN_PHOTO = /^(画像|写真|動画)$/;
const PLAIN_OTHER = /^(スタンプ|ファイル|連絡先|位置情報|ボイスメッセージ)$/;
const NOTE = /^(新しいノートを作成しました|ノートをシェアしました|ノートを作成しました)。?$/;
const NOTICE = /^グループの設定が変更されました。|^.{1,40}が(グループのプロフィール画像を変更しました|グループ名を.*変更しました|QRコードやリンクを使ったグループへの招待を.*しました|グループに参加しました|グループを退会しました)。?$/;

const pad = (n) => String(n).padStart(2, "0");

function readTime(m) {
  const half = (m[1] ?? m[4] ?? "").toUpperCase();
  let h = Number(m[2]);
  if (half === "午後" || half === "PM") h = (h % 12) + 12;
  if (half === "午前" || half === "AM") h %= 12;
  return h < 24 && Number(m[3]) < 60 ? `${pad(h)}:${m[3]}` : null;
}

function readDate(line) {
  const m = DATE_LINE.exec(line.trim());
  const key = m && `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  return key && isDateKey(key) ? key : null;
}

// 同じ履歴をもう一度読んでも二重にならないよう、中身から id を作る（cyrb53）
function hash(s) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** 空白区切りだと、空白入りの名前と本文の境目が分からない。ほとんどの行で続きが同じなら、そこまでを名前とみなす */
function spacedNames(bodies) {
  const groups = Map.groupBy ? Map.groupBy(bodies, (b) => b.split(" ")[0]) : bodies.reduce((m, b) => {
    const k = b.split(" ")[0];
    return m.set(k, [...(m.get(k) ?? []), b]);
  }, new Map());
  const names = [];
  for (const [first, list] of groups) {
    let name = first;
    while (list.length >= 5) {
      const next = new Map();
      for (const b of list) {
        const word = b.slice(name.length + 1).split(" ")[0];
        next.set(word, (next.get(word) ?? 0) + 1);
      }
      const [word, n] = [...next].sort((x, y) => y[1] - x[1])[0];
      if (!word || n < list.length * 0.8) break;
      name += " " + word;
    }
    names.push(name);
  }
  return names.sort((x, y) => y.length - x.length);
}

/** → { messages: [{ id, date, time, name, text, createdAt }], photos: 入らなかった写真・動画の数, notes: 本文の無いノートの印がある日 } 。LINE の履歴でなければ null */
export function parseLine(source) {
  const lines = source.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  const tabbed = lines.some((l) => TAB_LINE.test(l));
  const start = tabbed ? TAB_LINE : SPACE_LINE;
  if (!lines.some((l) => start.test(l)) || !lines.some(readDate)) return null;
  const names = tabbed ? [] : spacedNames(lines.map((l) => start.exec(l)?.[5]).filter(Boolean));

  // 本文の中に日付だけの行があることもある。次に時刻の行か別の日付が来るときだけ、日の区切りとみなす
  const isHeader = (i) => {
    if (!readDate(lines[i])) return false;
    let j = i + 1;
    while (j < lines.length && !lines[j].trim()) j++;
    return j < lines.length && (start.test(lines[j]) || !!readDate(lines[j]));
  };

  const raw = [];
  let date = null, current = null;
  for (let i = 0; i < lines.length; i++) {
    const m = start.exec(lines[i]);
    const time = m && readTime(m);
    if (time && date) {
      const rest = m[5];
      let name = "", text = rest;
      if (tabbed) {
        const cut = rest.indexOf("\t");
        if (cut >= 0) { name = rest.slice(0, cut); text = rest.slice(cut + 1); }
      } else {
        name = names.find((n) => rest === n || rest.startsWith(n + " ")) ?? "";
        text = rest.slice(name.length + 1);
      }
      current = { date, time, name: name.trim(), text };
      raw.push(current);
    } else if (isHeader(i)) {
      date = readDate(lines[i]);
      current = null;
    } else if (current) {
      current.text += "\n" + lines[i];
    }
  }

  const messages = [];
  const seen = new Map();
  let photos = 0;
  const notes = [];
  for (const r of raw) {
    let text = r.text.trim();
    // スマホ版は、改行のある本文だけを " " で囲む
    if (text.includes("\n") && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1).replaceAll('""', '"').trim();
    if (PHOTO.test(text) || (!tabbed && PLAIN_PHOTO.test(text))) { photos++; continue; }
    if (NOTE.test(text)) { notes.push(r.date); continue; }
    if (NOTICE.test(text) || (!tabbed && PLAIN_OTHER.test(text))) continue;
    text = text.replace(/^\[(ノート|Notes?)\]\s*(?=\S)/i, "");
    if (!r.name || !text || NOT_WORDS.test(text)) continue; // 名前の無い行は「参加しました」などの案内
    const base = [r.date, r.time, r.name, text].join("\n");
    const nth = (seen.get(base) ?? 0) + 1;
    seen.set(base, nth);
    const [y, mo, d] = r.date.split("-").map(Number);
    const [h, mi] = r.time.split(":").map(Number);
    messages.push({
      id: `line-${hash(base + "\n" + nth)}`, date: r.date, time: r.time, name: r.name, text,
      createdAt: new Date(y, mo - 1, d, h, mi).getTime() + (messages.length % 60000),
    });
  }
  return { messages, photos, notes };
}
