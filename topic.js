// 「本日のトピック」。日記の文を、1行に収まる長さへ縮める。
// ここは端末の中だけで行い、ことばは足さず、言い換えもしない（書いてある所を選んで、残すだけ）。長押しした1件をAIでまとめるのは gist.js
import { brief } from "./links.js";
import { POOP } from "./poop.js";

/** 日付の上の1行に収まる文字数の目安。画面の幅で変わる */
export const fit = () => Math.max(17, Math.min(24, Math.floor((Math.min(innerWidth, 560) - 54) / 15)));

const size = (s) => [...s].length;
const CLOCK = /^(?:(?:AM|PM|午前|午後)?\s*\d{1,2}(?:[:：]\d{2}|時(?!間)(?:\d{1,2}分|半)?)(?:\s*(?:頃|ごろ|すぎ|過ぎ))?\s*[〜~～ー-]?\s*)+(?:に(?=.)|から(?=.)|、)?\s*/i;
const OPENING = /^(?:そして|それから|そのあと|その後|あとは|それで|今日は|きょうは|今日も|本日は|とりあえず|ちなみに|なんか|さて|ということで|というわけで|で、)、?\s*/;
const CLOSING = /(?:のだった|んだけど|ですけど|だけど|けどね|けど|なのですが|ですが)[…。.]*$/;
const BIG = /ついに|やっと|とうとう|初めて|はじめて|初(?=[^期])|最高|最後|優勝|合格|勝っ|記念|誕生日|当たっ|当選|完成|完了|達成|納め|届い|買っ|契約|退院|入院|亡くな|事故|地震|再会|満開|絶景|感動|すごかっ|すごい|おいしかっ|美味しかっ|おいしい|美味しい|美味い|うまい|楽しかっ|うれし|嬉し|びっくり|まさか|壊れ|なくし|発見|決まっ|決定|卒業|入学|結婚|引っ越|旅行|観戦|ライブ|花火|祭/g;
const DAILY = /^(?:起きた|起床|寝る|寝ます|おやすみ|おはよう|帰宅|ただいま|出発|到着|着いた|朝(?:ご飯|ごはん)|昼(?:ご飯|ごはん)|夜(?:ご飯|ごはん)|晩(?:ご飯|ごはん)|お?風呂|出勤|退勤)/;

/** 前後の、無くても通じる所を外す */
const trim = (s) => s.trim().replace(CLOCK, "").replace(OPENING, "").replace(/^[、。・…+＋)）\s]+|[、。．\s]+$/g, "").replace(CLOSING, "").replace(/[、\s]+$/, "").trim();

/** トピックらしさ。出来事や気持ちを書いた文ほど高く、毎日書くようなこと・数字ばかりの文は低い */
export const weight = (s) => Math.min(s.match(BIG)?.length ?? 0, 2) * 1.5 - (DAILY.test(s) ? 2 : 0) - (s.includes(POOP) ? 4 : 0) - ((s.match(/\d/g)?.length ?? 0) > size(s) / 4 ? 2 : 0) - (/^[^ぁ-んァ-ヶ一-龠a-zA-Z]*$/.test(s) ? 6 : 0);

// 文の切れ目。改行と「。！？」のほか、「〜したw」や絵文字のあとも切れ目とみなす
const ENDS = /\n|\u3000|(?<=[。！？!?])(?![。！？!?])|(?<=[^\x00-\x7f][wｗ]+)(?![wｗ\x00-\x7f]|$)|(?<=[♡♥\p{Extended_Pictographic}]\ufe0f?)(?![♡♥\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f\u200d]|$)/u;

/* 文を「年賀状を」「夕方から」「書き終わった」のようなまとまりに分け、大事でないものから外していく */
const PARTICLE = /^(?:は|が|を|に|で|と|の|へ|も|や|から|まで|より|とか|って|て|けど|けれど|ので|し|たら|ながら|には|では|とは|でも)$/;
const HELPER = /^(?:い[るたてま]|た$|だ|る$|き[たて]|くる|なっ|なる|なり|なら|し[たてま]|する|され|でき|出来|あっ|ある|あり|な[いか]|み[たる]|しま|ちゃ|おい|おく|くれ|もら|行っ|行く|いっ|いく|来|ない|ます|です|らし|そう|よう|の$|ん$|っ)/;
const EXTRA = /^(?:とても|すごく|めちゃ|めっちゃ|かなり|ちょっと|少し|けっこう|結構|やっぱり?|やはり|なんか|なんだか|たぶん|多分|もう|まだ|また|いつも|さすがに|とりあえず|ついでに|そのまま|今日|きょう|今朝|朝|昼|夕方|夜|昨日|明日|午前|午後|さっき|いま|今|まずは?|あと|次|最後|みんな|自分)/;
let cutter;
function chunks(sentence) {
  cutter ??= new Intl.Segmenter("ja", { granularity: "word" });
  const out = [];
  let open = false; // 前のまとまりに、まだ続くか
  for (const { segment: w } of cutter.segment(sentence)) {
    const last = out.at(-1);
    if (!last) { out.push({ text: w, end: "" }); open = true; continue; }
    if (/^[、,\s]+$/.test(w)) { last.end = "、"; open = false; continue; }
    const comma = last.end === "、", end = PARTICLE.test(w) && (w !== "し" || /[いるただうくすつぬむぐ]$/.test(last.text)); // 「話し」の「し」は、つなぎの「し」ではない
    if (open || (!comma && (end || HELPER.test(w) || /^[+＋・&＆/／ー〜~=＝→]/.test(w)))) { last.text += w; last.end = end ? w : ""; open = !end; }
    else { out.push({ text: w, end: "" }); open = true; }
  }
  return out;
}
/** まとまりの大事さ。何を・どうした が高く、いつ・どのくらい は低い */
function worth(c, i, all) {
  const lastOne = i === all.length - 1;
  if (EXTRA.test(c.text) && !lastOne) return 0.5;
  if (lastOne) return 5;
  if (/^(?:を|が|は|も|とか|や|と)$/.test(c.end) || c.end === "、" && !/(?:て|けど|から|ので|し|たら)$/.test(c.text)) return 4;
  if (c.end === "の") return 2.5;
  if (/^(?:に|で|へ)$/.test(c.end)) return 3;
  return 1.5; // 「〜して」「〜けど」「〜から」
}

/** ここで話がいったん切れる */
const CLAUSE = /^(?:て|って|けど|けれど|ので|し|から|たら|ながら)$/;

/** ひらがなだけの短い述語（「した」「あった」「くれた」）。それだけでは何のことか分からない */
const thin = (c) => /^[ぁ-んー]{1,7}$/.test(c.text) && !/^(..)\1/.test(c.text); // 「ぴかぴか」は、それだけで分かる

/** 長い文は、「〜した、」「〜けど、」の所でも分ける。「りんご、みかん」のような並びは分けない */
const clauses = (s, max) => (size(s) <= max ? [s] : s.split(/(?<=(?:た|て|る|い|し|けど|から|ので|って)、)/));

/** 日記1件の全体を、max 文字までの1行に縮める。文を1つ選ぶのではなく、どの文からも「何を・どうした」を残してつなぐ。
    入りきらないときは、毎日書くようなことや、数字ばかりの文から外す。縮めようがなければ空 */
export function shorten(text, max = fit()) {
  const parts = brief(text).replace(/（[^（）\n]*）|\([^()\n]*\)/g, " ").split(ENDS).flatMap((s) => clauses(trim(s), max)).map(trim)
    .map((s) => s.replace(/^(?:まで|から|より|には|では|は|が|を|に|で|と|も|の|か|って)(?=[一-龠ァ-ヶ])/, "")).filter((s) => size(s) > 1).map((s, i) => {
      const [, body, tail] = s.match(/^(.*?)([!！?？♡♥wｗ…\p{Extended_Pictographic}\ufe0f]*)$/su);
      const list = chunks(body || s);
      // 核は、終わりの述語と、その前の1つ。述語だけでは分からないときは、分かることばが出るまでさかのぼる
      let core = list.length - 1;
      while (core > 0 && thin(list[core])) core--;
      if (core > 0 && /^(?:を|が|は|に|も|と|で|へ|まで)$/.test(list[core - 1].end)) core--;
      while (core > 0 && list[core - 1].end === "の" && size(list.slice(core).map((c) => c.text).join("")) <= 4) core--; // 「勝利」だけでなく「京都の勝利」
      list.forEach((c, n) => { c.on = false; c.core = n >= core; c.worth = worth(c, n, list); });
      return { list, tail: body ? tail : "", on: false, score: weight(s) + (i ? 0 : 2) - (list.slice(core).every(thin) ? 5 : 0) - (/[?？]$/.test(s) ? 1 : 0) - (size(body || s) <= 2 ? 3 : 0) + Math.min(size(s), 12) / 12 };
    });
  const line = () => {
    const on = parts.filter((p) => p.on);
    return on.map((p, i) => {
      const kept = p.list.filter((c) => c.on);
      return kept.map((c, n) => c.text + (c.end === "、" && n < kept.length - 1 ? "、" : "")).join("") + (i === on.length - 1 ? p.tail : "");
    }).join("、");
  };
  const fits = () => size(line()) <= max;
  // まず、大事な文から順に核だけを入れ、残った幅に、いつ・どこで などを戻す
  for (const p of parts.toSorted((a, b) => b.score - a.score)) {
    if (p.score < -0.5 && parts.some((x) => x.on)) break; // 「起きた」「帰宅」などは、ほかに書くことが無い日だけ
    p.on = true;
    for (const c of p.list) c.on = c.core;
    if (!fits()) { p.on = false; for (const c of p.list) c.on = false; }
  }
  const rest = parts.filter((p) => p.on).flatMap((p) => p.list.map((c, n) => ({ p, c, n }))).filter(({ c }) => !c.on).sort((a, b) => b.c.worth - a.c.worth || b.n - a.n);
  for (const { p, c, n } of rest) {
    if (c.on) continue;
    // 「襟が（黄ばんでたから）漂白」のように、かかる先を飛ばすと意味が変わるので、かかる先までまとめて戻す
    const to = c.end === "は" || c.end === "、" ? n : c.end === "の" ? n + 1 : p.list.findIndex((x, i) => i >= n && (i === p.list.length - 1 || CLAUSE.test(x.end)));
    const add = p.list.slice(n, to + 1).filter((x, i, all) => !x.on && (i === 0 || i === all.length - 1 || c.end === "の"));
    for (const x of add) x.on = true;
    if (!fits()) for (const x of add) x.on = false;
  }
  if (line()) return line();
  const [first] = parts.toSorted((a, b) => b.score - a.score);
  if (!first) return "";
  const last = first.list.at(-1).text; // 核だけでも長すぎるとき
  return size(last) <= max && !thin(first.list.at(-1)) ? last : `${[...first.list.filter((c) => c.core).map((c) => c.text).join("")].slice(0, max - 1).join("")}…`;
}
