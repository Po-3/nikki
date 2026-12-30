// 「本日のトピック」。日記の文を、1行に収まる長さへ縮める。
// 日記の文は外へ送らない決まりなので、端末の中だけで行う。ことばは足さず、言い換えもしない（書いてある所を選んで、残すだけ）
import { brief } from "./links.js";
import { POOP } from "./poop.js";

export const FIT = 20; // 日付の上の1行に収まる文字数の目安

const size = (s) => [...s].length;
const CLOCK = /^(?:(?:AM|PM|午前|午後)?\s*\d{1,2}(?:[:：]\d{2}|時(?!間)(?:\d{1,2}分|半)?)(?:\s*(?:頃|ごろ|すぎ|過ぎ))?\s*[〜~～ー-]?\s*)+(?:に(?=.)|から(?=.)|、)?\s*/i;
const OPENING = /^(?:そして|それから|そのあと|その後|あとは|それで|今日は|きょうは|今日も|本日は|とりあえず|ちなみに|なんか|さて|ということで|というわけで|で、)、?\s*/;
const CLOSING = /(?:のだった|んだけど|ですけど|だけど|けどね|けど|なのですが|ですが)[…。.]*$/;
const BIG = /ついに|やっと|とうとう|初めて|はじめて|初(?=[^期])|最高|最後|優勝|合格|勝っ|記念|誕生日|当たっ|当選|完成|完了|達成|納め|届い|買っ|契約|退院|入院|亡くな|事故|地震|再会|満開|絶景|感動|すごかっ|すごい|おいしかっ|美味しかっ|おいしい|美味しい|美味い|うまい|楽しかっ|うれし|嬉し|びっくり|まさか|壊れ|なくし|発見|決まっ|決定|卒業|入学|結婚|引っ越|旅行|観戦|ライブ|花火|祭/g;
const DAILY = /^(?:起きた|起床|寝る|寝ます|おやすみ|おはよう|帰宅|ただいま|出発|到着|着いた|朝(?:ご飯|ごはん)|昼(?:ご飯|ごはん)|夜(?:ご飯|ごはん)|晩(?:ご飯|ごはん)|お?風呂|出勤|退勤)/;

let words;
/** 前を外してもよさそうな切れ目。話の切れ目（「〜して」「〜けど」）が先で、「〇〇は」のあとは最後（何の話か分からなくなるため） */
const JOINTS = [/^(?:て|って|けど|けれど|ので|し|から|、|,|\s+)$/, /^(?:に|で|へ|まで|より)$/, /^(?:の|と)$/, /^(?:は|が|を|も)$/];
function joints(s) {
  words ??= new Intl.Segmenter("ja", { granularity: "word" });
  const all = [...words.segment(s)];
  return JOINTS.flatMap((kind) => all.filter((x) => kind.test(x.segment)).map((x) => x.index + x.segment.length));
}

/** 前後の、無くても通じる所を外す */
const trim = (s) => s.trim().replace(CLOCK, "").replace(OPENING, "").replace(/^[、。・…+＋)）\s]+|[、。．\s]+$/g, "").replace(CLOSING, "").replace(/[、\s]+$/, "").trim();

/** その日のトピックらしさ。気持ちや出来事のことばを含むほど高く、毎日書くようなことは低い */
const weight = (s) => (s.match(BIG)?.length ?? 0) * 3 + (/[!！]/.test(s) ? 1 : 0) + Math.min(size(s), 12) / 6 - (DAILY.test(s) ? 3 : 0) - (s.includes(POOP) ? 6 : 0) - ((s.match(/\d/g)?.length ?? 0) > size(s) / 4 ? 3 : 0) - (/^[^ぁ-んァ-ヶ一-龠a-zA-Z]*$/.test(s) ? 9 : 0);

/** 高いもの。同じなら先に書いたほう */
const best = (list) => list.reduce((a, b) => (weight(b) > weight(a) ? b : a));

// 文の切れ目。改行と「。！？」のほか、「〜したw」や絵文字のあとも切れ目とみなす
const ENDS = /\n|\u3000|(?<=[。！？!?])(?![。！？!?])|(?<=[^\x00-\x7f][wｗ]+)(?![wｗ\x00-\x7f]|$)|(?<=[♡♥\p{Extended_Pictographic}]\ufe0f?)(?![♡♥\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f\u200d]|$)/u;

/** 1つの文を max 文字までに縮める */
function squeeze(s, max) {
  if (size(s) <= max) return s;
  // 読点で分けて、いちばんトピックらしい所から、入るだけ前後をつなぐ
  const bits = s.split(/(?<=、)|(?<=\s)/), at = bits.indexOf(best(bits));
  let [from, to] = [at, at + 1];
  for (let grew = true; grew;) {
    grew = false;
    for (const [f, t] of [[from, to + 1], [from - 1, to]]) {
      if (f < 0 || t > bits.length || size(trim(bits.slice(f, t).join(""))) > max) continue;
      [from, to, grew] = [f, t, true];
      break;
    }
  }
  s = trim(bits.slice(from, to).join(""));
  if (size(s) <= max) return s;
  // まだ長ければ、前の飾りを外す。日本語は、終わりのほうに「何をした」が来る
  const cut = joints(s).find((i) => size(s.slice(i)) <= max && size(s.slice(i)) >= 6 && !/^[はがをにでともの、。…+＋)）・]/.test(s.slice(i)));
  return cut ? s.slice(cut).trim() : `${[...s].slice(0, max - 1).join("")}…`;
}

/** 日記の文から作った、トピックの候補。よさそうな順に limit 件まで。どれも max 文字に収める */
export function headlines(text, { max = FIT, limit = 4 } = {}) {
  const parts = brief(text).replace(/（[^（）\n]*）|\([^()\n]*\)/g, " ").split(ENDS).map(trim).filter((s) => size(s) > 1);
  // 書き出しは、その日記でいちばん言いたいことが多いので、少し上に見る
  const order = parts.map((s, i) => [s, weight(s) + (i ? 0 : 1.5)]).sort((a, b) => b[1] - a[1]);
  return [...new Set(order.map(([s]) => squeeze(s, max)))].filter((s) => size(s) > 1).slice(0, limit);
}
