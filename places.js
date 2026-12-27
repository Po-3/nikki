// 日記の文から、場所の名前らしいものを見つける。決まった言葉の形だけで判断し、この端末の中で行う（どこにも送らない）
const HAN = "\\p{sc=Han}々ヶヵ";
const NAME = HAN + "ァ-ヴーA-Za-z0-9&・";

// 終わりがこれなら場所。1文字のものは漢字の名前にだけ付ける
const LONG_ENDS = "空港|漁港|温泉|公園|庭園|植物園|動物園|水族館|科学館|美術館|博物館|資料館|記念館|図書館|体育館|会館|役場|市役所|区役所|神社|大社|神宮|天満宮|稲荷|城跡|天文台|展望台|灯台|牧場|農園|商店街|市場|病院|医院|クリニック|内科|外科|歯科|皮膚科|眼科|耳鼻科|小児科|脳外科|薬局|ホテル|旅館|旅荘|山荘|民宿|ゲストハウス|ペンション|ロッジ|キャンプ場|センター|プラザ|モール|タワー|渓谷|高原|海岸|海水浴場|食堂|珈琲店|ベーカリー|製麺所|本店|支店|小学校|中学校|高校|大学|保育園|幼稚園|インター|(?<=[ぁ-ん\\p{sc=Han}ァ-ヴー])(?:SA|PA|IC)";
const SHORT_ENDS = "駅|港|寺|城|ダム";
// よくあるお店。後ろに漢字の店名が続けば、それも名前に入れる
const SHOPS = "東横INN|東横イン|ルートイン|ドーミーイン|コンフォートイン|相鉄フレッサイン|フレッサイン|ヴィアイン|イオンモール|イオンスタイル|イオンタウン|イオン|セブンイレブン|セブン|ローソン|ファミリーマート|ファミマ|ミニストップ|セイコーマート|デイリーヤマザキ|ドン・キホーテ|ドンキホーテ|ドンキ|イトーヨーカドー|ヨーカドー|西友|ライフ|オーケー|ロピア|業務スーパー|コストコ|ベイシア|ニトリモール|ニトリ|IKEA|ダイソー|セリア|キャンドゥ|ユニクロ|しまむら|西松屋|アカチャンホンポ|トイザらス|ヨドバシ|ビックカメラ|ヤマダ電機|ケーズデンキ|ブックオフ|ハードオフ|トレファク|フィットケア|マツキヨ|ウエルシア|スギ薬局|サイゼリヤ|サイゼ|ガスト|ココス|デニーズ|ジョナサン|バーミヤン|ロイヤルホスト|びっくりドンキー|マクドナルド|マック|モスバーガー|モス|ケンタッキー|ミスド|スターバックス|スタバ|ドトール|コメダ|タリーズ|サンマルク|すき家|吉野家|松屋|なか卯|丸亀製麺|はま寿司|スシロー|くら寿司|かっぱ寿司|魚べい|餃子の王将|日高屋|幸楽苑|リンガーハット|ららぽーと|アピタ|ラウンドワン";

const START = `(?<![${NAME}])`;
const END = `(?![${NAME}])`;
const ENDS = new RegExp([
  `${START}(?:[${NAME}]{2,8}の)?[${NAME}]{1,12}?(?:${LONG_ENDS})${END}`,
  `${START}[${NAME}]{0,8}[${HAN}](?:${SHORT_ENDS})${END}`,
  // 「ホテル〇〇」「民宿〇〇」。「ホテル到着」「ホテル朝食」のような、続けて書いただけのものは除く
  `${START}(?:ホテル|旅館|民宿|ゲストハウス|ペンション|ロッジ)(?!到着|出発|着|発|朝|夕|昼|夜|代|内|前|近|横|隣|側|予約|生活|住|泊|戻|探|選|チェック|フロント|ロビー|ビュッフェ|バイキング|レストラン|キャンセル|ランチ|ディナー)[${NAME}]{2,14}${END}`,
  `${START}[${NAME}]{1,8}駅(?=(?:到着|出発|着|発)(?![${NAME}]))`,
  // ひらがなの名前。「もよりの駅」「行った公園」のような、ふつうの文は除く
  `(?<![ぁ-ん${NAME}])[ぁ-ん]{1,7}[^のなたいるくでにはをがともへてぁぃぅぇぉっ${NAME}\\s、。！？!?「」()・…]駅(?![ぁ-ん]*線|[${NAME}])`,
  `(?<![ぁ-ん${NAME}])[ぁ-ん]{1,7}[^のなたいるくでにはをがともへてぁぃぅぇぉっ${NAME}\\s、。！？!?「」()・…](?:公園|温泉|牧場|農園|食堂|神社|病院|医院|薬局|商店街)${END}`,
  `(?<![ぁ-ん${NAME}])[ぁ-ん${NAME}]{2,8}の湯(?![ぁ-ん${NAME}]*[${HAN}])`,
].join("|"), "gu");
const SHOP = new RegExp(`(?<![ァ-ヴーA-Za-z])(${SHOPS})([${NAME}]*)`, "gu");
const MICHI = new RegExp(`道の駅[ 「『]*([ぁ-ん${NAME}]+)`, "gu");
const ARRIVE = new RegExp(`${START}([${NAME}]{2,12})(?:に|へ)?(?:到着|着いた)`, "gu");

const CLOCK = /(?:AM|PM)?\d{1,2}(?::\d{2}|時(?:\d{1,2}分|半|間)?)(?:頃|ごろ|すぎ|過ぎ|前)?/gi;
// 名前の前に付いて続けて書かれることば
const LEAD = /^(?:今日|明日|昨日|今度|今(?![井宿村川泉治池里津])|元(?![町箱])|次|朝(?![日倉霧来])|昼|夜|w+|\d+(?:階|軒目|時間|分|人|回|月|日|番目|番|位)|\d+(?![\p{sc=Han}ァ-ヴー]))+/u;
// 名前のうしろに付いて続けて書かれることば
const TAIL = /(?:(?:到着|出発|閉店|開店|今日|明日|昨日|駐車場|手前).*|(?:着|発|行|寄|向|戻|見|買|辺|近|隣|裏|w+))$/u;
const NOT_SHOP = /^(?:ペイ|カード|アプリ|ポイント|銀行|ギフト|カフェ|レシート)/;
const COMMON = new Set(("茨城|宮城|道明寺|吉祥寺|国分寺|天然温泉|日帰り温泉|ショッピングモール|ショッピングセンター|チャンスセンター|ケアプラザ|消費者センター|交流センター|コールセンター|サービスセンター|ホームセンター|カスタマーセンター|配送センター|キャットタワー|ビジネスホテル|ラブホテル|カプセルホテル|総合病院|動物病院|市民病院|大学病院|一般病院|道の駅|まちの駅|最寄駅|最寄り駅|無人駅|乗換駅|各駅|終着駅|次駅|到着駅|出発駅|県境ホテル|女子高校|市立小学校|市立中学校|公立高校|私立高校|社員食堂|学生食堂|大衆食堂|調剤薬局|市役所|区役所|整形外科|形成外科|小児科|郵便局|フードセンター|ゲームセンター|データセンター").split("|"));
const NOT_ARRIVED = /^\d|(?:分|時間|階|人|線|便|荷物|商品|宅配|注文|今日|昨日|明日|時刻|自宅|無事|予定|定刻|先|本人|全員)$/u;

/** 全角英数などをそろえた文と、もとの文での位置 */
function even(text) {
  let flat = "";
  const from = [], to = [];
  let at = 0;
  for (const ch of text) {
    for (const c of ch.normalize("NFKC").split("")) { flat += c; from.push(at); to.push(at + ch.length); }
    at += ch.length;
  }
  return { flat: flat.replace(CLOCK, (m) => "\n".repeat(m.length)), from, to };
}

/** 「道の駅」に続くひらがな混じりの名前を、助詞や動詞の手前で切る */
function cutMichi(run) {
  if (/^(?:\d|だ|[でのをにはへもと](?![ぁ-んー])|で|の(?:手前|隣|近く)|きて|来|巡り|登録|出発|到着|寄|着)/u.test(run)) return "";
  const m = run.match(new RegExp(`^.{2,}?(?=(?:で|に|は|が|を|も|へ|とか|から|まで)(?:[${NAME}]|$)|で[ぁ-ん]|の(?:近く|隣|手前|中|駐車場|[ァ-ヴ])|(?:到着|出発|着|寄|行)|$)`, "u"));
  return m && [...m[0]].length <= 14 ? m[0] : "";
}

/** 1つの文から [{ from, to, name }]。name は書き方をそろえた名前 */
export function findPlaces(text) {
  const { flat, from, to } = even(text);
  const found = [];
  const free = (a, b) => found.every((x) => b <= x.a || a >= x.b);
  const add = (a, name, label = name) => {
    const b = a + name.length;
    if (name.length >= 2 && free(a, b)) found.push({ a, b, name: label });
  };
  for (const m of flat.matchAll(MICHI)) {
    const name = cutMichi(m[1]);
    if (name) add(m.index, m[0].slice(0, m[0].length - m[1].length + name.length), `道の駅 ${name}`);
  }
  for (const m of flat.matchAll(SHOP)) {
    const rest = m[2].replace(TAIL, "");
    if (NOT_SHOP.test(m[2])) continue;
    const branch = new RegExp(m[1].endsWith("モール") ? `^[${NAME}]{2,12}$` : `^[${HAN}][${NAME}]{1,12}$`, "u").test(rest) ? rest : "";
    if (!branch && /^[ァ-ヴーA-Za-z]/.test(rest)) continue; // 「マックス」のような、別のことば
    add(m.index, m[1] + branch);
  }
  for (const m of flat.matchAll(ENDS)) {
    let lead = m[0].match(LEAD)?.[0].length ?? 0;
    // 「秋田の乳頭温泉」は「乳頭温泉」。「風土記の丘資料館」のように、分けると名前にならないものはそのまま
    const inner = m[0].slice(lead).match(/^.*の(?=[^の丘里郷森湯滝杜][^の]{2,}$|[^の]+の湯$)/u);
    if (inner) lead += inner[0].length;
    const name = m[0].slice(lead);
    // ひらがなの名前が途中で切れたもの（「のどかの丘資料館」の「丘資料館」）は拾わない
    if (!lead && /[ぁ-ん]$/.test(flat.slice(0, m.index)) && /^[丘里郷森ヶヵ々]/u.test(name)) continue;
    if (/^[^・]*(?:内科|外科|皮膚科|眼科|歯科)・/u.test(name)) continue; // 診療科を並べただけ
    if ([...name].length >= 3 - /駅$/.test(name) && !COMMON.has(name) && !/(?:茨城|宮城)$/.test(name) && !new RegExp(`^(?:${LONG_ENDS}|${SHORT_ENDS})$`, "u").test(name)) add(m.index + lead, name);
  }
  return found.sort((x, y) => x.a - y.a).map(({ a, b, name }) => ({ from: from[a], to: to[b - 1], name }));
}

/** どの町にもあるお店の名前だけ（支店名なし）か */
const CHAIN = new RegExp(`^(?:${SHOPS})$`, "u");
export const isChain = (name) => CHAIN.test(name);

/** 「〇〇到着」の〇〇。1回だけでは場所と言い切れないので、数えるのは呼ぶ側 */
export const arrivedAt = (text) => [...even(text).flat.matchAll(ARRIVE)].map((m) => m[1].replace(LEAD, "")).filter((n) => n.length >= 2 && !NOT_ARRIVED.test(n));
