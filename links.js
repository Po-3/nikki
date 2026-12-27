// 文の中のURL。押すと開けるようにし、YouTube の動画はサムネイルも出す。
// 通信する相手は YouTube だけで、送るのは動画の番号だけ。一度取ったサムネイルは端末に置き、次からは通信しない

const URLS = /https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/gi; // 日本語の文字が来たら、そこで終わり
const NAMES = { "youtube.com": "YouTube", "youtu.be": "YouTube", "x.com": "X", "twitter.com": "X", "instagram.com": "Instagram", "tiktok.com": "TikTok", "vt.tiktok.com": "TikTok", "vm.tiktok.com": "TikTok", "maps.app.goo.gl": "Googleマップ", "nicovideo.jp": "ニコニコ動画", "nico.ms": "ニコニコ動画", "tabelog.com": "食べログ" };
const PLAY = new Set(["YouTube", "TikTok", "ニコニコ動画"]); // 動画のサイト。印を付ける
const isMovie = (id) => /^[\w-]{11}$/.test(id ?? "");

function movieId(url, host) {
  const [, first, second] = url.pathname.split("/");
  const id = host === "youtu.be" ? first : host !== "youtube.com" ? "" : ["shorts", "live", "embed"].includes(first) ? second : url.searchParams.get("v");
  return isMovie(id) ? id : undefined;
}

/** 文の中のURL [{ from, to, url, name: 見せる名前, known: 名前を知っているサイトか, play: 動画のサイトか, movie: YouTube の動画の番号 }] */
export function urlsIn(text) {
  const list = [];
  for (const m of text.matchAll(URLS)) {
    let word = m[0];
    // 文の終わりの「.」や、URLを囲んでいるかっこは、URLに入れない
    for (;;) {
      const last = word.at(-1), open = { ")": "(", "]": "[" }[last];
      if (!/[.,;:!?'*]/.test(last) && !(open && word.split(last).length > word.split(open).length)) break;
      word = word.slice(0, -1);
    }
    let url;
    try { url = new URL(word); } catch { continue; }
    if (!url.hostname.includes(".")) continue;
    const host = url.hostname.replace(/^(www|m|mobile|music)\./, "");
    list.push({ from: m.index, to: m.index + word.length, url: url.href, name: NAMES[host] ?? host, known: host in NAMES, play: PLAY.has(NAMES[host]), movie: movieId(url, host) });
  }
  return list;
}

/** 一覧などで短く見せるとき用。長いURLを、サイトの名前に替える */
export const brief = (text) => urlsIn(text).reduceRight((t, { from, to, name }) => `${t.slice(0, from)}${name}のリンク${t.slice(to)}`, text);

/** 一覧に出すときの { title: 「」でくくった題名, note: ほかに書いてあること }。題名が無ければ、書いてあることを題名にする */
export function aboutLink(text, { from, name }) {
  const [, title] = /「(.+)」[^\n]*\n?$/.exec(text.slice(0, from)) ?? [];
  let rest = urlsIn(text).reduceRight((t, u) => t.slice(0, u.from) + t.slice(u.to), text);
  if (title) rest = rest.split("\n").filter((line) => !line.includes(`「${title}」`)).join("\n");
  const note = rest.replace(/\s+/g, " ").trim();
  return title ? { title, note } : { title: note || `${name}のリンク`, note: "" };
}

/** 自分で書いた所だけにした文（長さは同じ）。動画の題名に出てくる宿や駅を、行った場所と取り違えないため */
export function ownWords(text) {
  for (const { from, movie } of urlsIn(text)) {
    if (!movie) continue;
    const before = text.slice(0, from).replace(/\n$/, "");
    const start = before.lastIndexOf("\n") + 1, line = before.slice(start).trim();
    if (/^「.*」$/.test(line) || /YouTube/.test(line)) text = text.slice(0, start) + "\n".repeat(from - start) + text.slice(from);
  }
  return text;
}

const SHELF = "movies-of-nikki"; // sw.js が版を上げるときに消すのは「nikki-」で始まるものだけ
const ask = async (url) => {
  const got = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(8000) });
  if (!got.ok) throw new Error(`YouTube ${got.status}`);
  return got;
};
const shown = new Map(); // 動画の番号 → 画像のURL
/** サムネイル。取れなければ失敗する（圏外、消された動画） */
export function movieImage(id) {
  if (!shown.has(id)) shown.set(id, (async () => {
    const url = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    const shelf = await caches.open(SHELF);
    let got = await shelf.match(url);
    if (!got) {
      got = await ask(url);
      await shelf.put(url, got.clone()).catch(() => {}); // 空きが無くても、いまは出せる
    }
    return URL.createObjectURL(await got.blob());
  })().catch((err) => { shown.delete(id); throw err; }));
  return shown.get(id);
}
/** 動画の題名。取れなければ "" */
export async function movieTitle(id) {
  try {
    const { title } = await (await ask(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`)).json();
    return typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  } catch { return ""; }
}
