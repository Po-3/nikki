// 1日の日記の文から、出費を読み取る（家計簿へ書き写すため）。端末の中だけで行い、文はどこへも送らない。
// 言いきれない金額（渡した・もらった・売れた・気になる など）は、理由を付けて別に返し、合計には入れない

export const GENRES = ["食費", "交通", "ガソリン", "宿・お風呂", "観光・お参り", "買い物", "その他"];

// 上から順に見て、はじめに当てはまったもの
const LIKE = [
  ["その他", /粗大ゴミ|募金|寄付|自治会|町内会|病院|診察|処方|薬代|クリーニング|コインランドリー|洗濯代|美容室|美容院|床屋|カット代/],
  ["ガソリン", /ガソリン|ガソスタ|給油|軽油|灯油|ガス満|満タン|注入|\d(?:L|リットル)(?![a-z])/i],
  ["交通", /IC(?![a-z])|JCT|高速|料金所|下車|駐車|駐輪|パーキング|電車|バス代|バス停|切符|きっぷ|乗車|新幹線|特急|フェリー|渡船|タクシー|アクアライン|有料道路|道路|自動車道|中央道|横断道|バイパス|BP|ETC|駅行き|通行料|レンタカー|レンタサイクル|航空券|飛行機|Suica|PASMO/i],
  ["買い物", /メルカリ|アマゾン|アマポチ|Amazon|楽天市場|ヤフ[ーオフ]|Yahoo|ラクマ|ダイソー|セリア|キャンドゥ|ニトリ|ユニクロ|しまむら|ガチャ|洗剤|シャンプー|フライパン|パンツ|弁当箱|水筒|シャツ|ワンピ|パーカー|ニット|コート|スカート|Tee|インク|アイライナー|リップ|化粧|美容液|セラム/i],
  ["宿・お風呂", /入浴|風呂|温泉(?!卵|たまご|まんじゅう|饅頭)|の湯|銭湯|サウナ|岩盤浴|ドライヤー|ホテル|旅館|宿泊|素泊|宿(?!題)|チェックイン|民宿|ペンション|キャンプ場|RVパーク|車中泊/],
  ["観光・お参り", /賽銭|朱印|御城印|登城印|おみくじ|お守り|御守|絵馬|祈祷|初穂|拝観|参拝|入[館園場山]|観覧|見学|体験|チケット|ロープウェイ|ケーブルカー|リフト|遊覧|水族館|動物園|植物園|美術館|博物館|資料館|記念館|展望|映画|神社|神宮|大社|[^国]寺(?!井)|観音|不動尊|城(?=$|[^ァ-ヶ一-龠])/],
  ["食費", /ら[ーぁあ]めん|ラーメン|[中つ油担坦冷]?[けめ華]?(?:麺|めん(?!ど))|うどん|そば|蕎麦|餃子|ギョーザ|焼売|丼|定食|御膳|カレー|ライス|ごはん|ご飯|飯(?![能田山塚笠])|炒飯|チャーハン|寿司|すし|鮨|(?<!フライ|ジャ)パン(?![ツダフク])|おにぎり|おむすび|弁当|惣菜|コーヒー|珈琲|カフェ|ラテ|お茶|茶(?![色畑])|紅茶|ジュース|サイダー|ラムネ|コーラ|(?<![香清洪])水(?![族道着彩筒戸曜色洗槽])|ビール|酒|ワイン|プリン(?![タト])|ケーキ|アイス|ソフト|シェイク|スムージー|クリーム|ゼリー|餅|(?<![おき])もち(?!ゃ)|団子|だんご|ま[んー]じゅう|饅頭|大福|どら焼|羊羹|最中|チョコ|せんべい|煎餅|クッキー|サブレ|パイ(?![プルロ])|菓子|おやつ|スイーツ|ドーナツ|ワッフル|クレープ|パフェ|かき氷|グミ|飴|ガム|揚げ|焼き|やき(?=[とそいも]|$)|焼鳥|焼肉|刺し|チョリソ|はんぺん|ちくわ|天ぷら|せいろ|タマゴ|チュロス|ポカリ|アクエリ|ウインナー|ハム|たらこ|肉|牛|豚|鶏|魚|刺身|海鮮|干物|かまぼこ|えび|海老|カニ|蟹|貝|牡蠣|海苔|わかめ|野菜|果物|フルーツ|りんご|みかん|いちご|ぶどう|バナナ|メロン|すいか|きんかん|柿|栗|(?<![山高])梨|桃|ゆず|ねぎ|白菜|キャベツ|大根|人参|芋|きのこ|しいたけ|トマト|きゅうり|(?<!ボー)ナス|茄子|とうもろこし|枝豆|落花生|米|卵|たまご|チーズ|牛乳|ヨーグルト|納豆|豆腐|味噌|みそ|醤油|スープ|おでん|鍋(?!敷)|コロッケ|メンチ|カツ|たこ|お好み|ピザ|パスタ|スパゲ|グラタン|ドリア|オムライス|ハンバーグ|バーガー|ナゲット|ステーキ|サンド|サラダ|ポテト|ぽてと|ホットドッグ|フランク|ソーセージ|串|つまみ|ドリンク|ランチ|モーニング|食堂|食事|夜ご|昼ご|レストラン|自販|ジハンピ|セブン|ローソン|ファミマ|ファミリーマート|ミニストップ|デイリーヤマザキ|スーパー|マック|マクド|ガスト|サイゼ|スタバ|すき家|吉野家|松屋/],
  ["買い物", /買った|買って|購入|注文|落札|ドンキ|カインズ|コメリ|ドラッグ|マツキヨ|クリエイト|ウエルシア|ウェルシア|切手|はがき|ハガキ|ポストカード|シート|ファイル|ノート|ペン|手拭|タオル|シャツ|ワンピ|靴|バッグ|帽子|服|グッズ|フィギュア|カード|シール|ステッカー|キーホル|マグネット|ピンバッジ|ぬいぐるみ|おもちゃ|雑誌|漫画|ガイド本|お土産|おみやげ|電池|ティッシュ/],
];
const genreOf = (...texts) => {
  for (const t of texts) { const hit = t && LIKE.find(([, like]) => like.test(t)); if (hit) return hit[0]; }
  return "その他";
};

const BOUGHT = /買った|買いました|購入(?!予定)|注文した|落札(?!さ)|支払った|払った|ポチ/;
// 出費とは言いきれない書き方と、その理由。買ったと書いてあれば見ないもの（free）もある
const SUMMED = "ほかの出費の合計かもしれません";
const DOUBT = [
  [/給料|給与|賞与|ボーナス|収入|貯金|円(?:を|ほど|だけ)?\s*(?:貸し|借り|返し)た|(?:お金|現金)[^。、]{0,6}(?:貸し|借り|返し)た/, "収入や貸し借りかもしれません"],
  [/売れた|売れて|売った|売上|sold/i, "売れた金額かもしれません"],
  [/今のところ|行き帰り|往復で|合計|全部で|トータル/, SUMMED],
  [/月分|後払い分|請求|引き落とし/, "前の買い物の支払いかもしれません"],
  [/渡した|渡す|(?<!テーブル|席)チャージ|入金|振込|振り込|送金|立て替|立替|両替|換金|(?:お金|現金|ATM|預金|口座|銀行)[^。]{0,8}(?:おろ|下ろ)[しす]|円(?:を|ほど|だけ)?\s*(?:おろ|下ろ)[しす]|お釣り|おつり|出してく/, "お金の受け渡しかもしれません"],
  [/家計簿|合わ(?:ず|ない)/, "家計簿の話かもしれません"],
  [/もらった|貰った|もらえ|貰え|もらう|貰う|当たった|当選|抽選|還元|返金|受け取った|(?:円|お金|代金?)(?:が|を|も)?[^。、]{0,4}(?:返して|戻って)|バックされ/, "もらった金額かもしれません", true],
  [/気になる|欲しい|ほしい|予定|入札|最安|(?<!素晴|すば|可愛|かわい|愛|珍|めず|自分|新|誇)らしい|だって|並んでる|するずら|になるって|下がって|値上|値下|円(?:ぐらい|くらい|前後|以上|以下|超え|もする|する)/, "買っていないかもしれません", true],
];

// 金額のように見えて、払った額ではないもの
const NOT_BEFORE = /(?:ポイント|クーポン|残高|残額|割引き?|値引き?|割\d*人?|定価|通常|[-−])\s*$/;
const NOT_AFTER = /^(?:分|台|玉|札|硬貨|均|ショップ|寿司|オフ|OFF|安|引|割|相当|単位|ずつ|値|より|のほう|の方|なら|無料|の?(?:クーポン|ポイント|割引|値引))/i;
const GAS = /ガソリン|ガソスタ|給油|軽油|ガス満|満タン|注入|エネオス|ENEOS|エネジェット|\d\s*(?:L|リットル)(?![a-z])/i;
const NEAR = 40; // 店に着いてからこの分数までの金額は、その店のものとみなす

const minutes = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const STAMP = /(?:AM|PM|午前|午後)?\s*\d{1,2}(?::\d{2}|時(?!間)(?:\d{1,2}分|半)?)(?:頃|ごろ|すぎ|過ぎ)?(?:に|で|から)?/gi;
const EDGE = "\\s、。,.・!?+=:~〜→＝×/";
const trim = (s) => s.replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u{1f3fb}-\u{1f3ff}♡♪]/gu, "")
  .replace(new RegExp(`^(?:[${EDGE})」』]|w+(?=[^\\x00-\\x7f]))+`), "").replace(new RegExp(`(?:[${EDGE}(「『]|w+$)+$`), "").trim();
const DULL = /^(?:[\d,.]+円?|約|計|お?会計|小計|だった|最大|そして|しかも|それで|ちょうど|税込|ぐらい|くらい|[ぁ-ん]|\d+(?:[個回本枚人袋つ分]|時間)|ずつ|引き|割引き?|込み|送料込み?|(?:アマポチ|購入|注文|落札|買った|買って|頼んだ)(?:した)?)$/; // これだけでは、何に払ったか分からない言葉
const OFFER = /ポイント|クーポン|割引|値引|使って/;
const num = (s) => Number(s.replace(/,/g, ""));
/** 「1万2500円」「1万5千円」「千円」や、「498円(税込537円)」を、払った額の数字にそろえる */
const evenYen = (text) => text
  .replace(/(\d[\d,]*)\s*万\s*(\d[\d,]*)\s*(千)?\s*円/g, (_, a, b, k) => `${num(a) * 10000 + num(b) * (k ? 1000 : 1)}円`)
  .replace(/(\d+(?:\.\d+)?)\s*千\s*円(?!札)/g, (_, a) => `${Math.round(a * 1000)}円`)
  .replace(/(?<![\d数何一二三四五六七八九十百万])千円(?!札|前後|[くぐ]らい|以|台)/g, "1000円")
  .replace(/\d[\d,]*円\s*\(\s*税込み?\s*(\d[\d,]*)円?\s*\)/g, "$1円");
/** 金額のすぐ前の文から、何に払ったかを取り出す。分からなければ空 */
function nameOf(text) {
  const parts = text.split(STAMP).flatMap((x) => x.split(/[。!?→]|\d[\d,]*円|w+(?=[^\x00-\x7f]|$)/)).map(trim).filter((x) => x && !DULL.test(x));
  let name = parts.findLast((x) => !OFFER.test(x)) ?? "";
  if (name.length > 24) { // 長い文は、読点で区切った後ろのほう（かっこの中では区切らない）
    const bits = name.split(/[、\s](?![^()]*\))/).map(trim).filter((x) => x && !DULL.test(x));
    name = bits.at(-1) ?? name;
  }
  if (name.lastIndexOf("(") > name.lastIndexOf(")")) name = name.slice(0, name.lastIndexOf("(")) || name.slice(1);
  name = name.replace(/^(?:で|を|が|と|は|も|の)(?=[^ぁ-ん])/, "").replace(/(.{2,}?)(?:を)?(?:買った|購入した?|注文した|落札した?|アマポチ(?:した)?|ゲット(?:した)?|頼んだ|だった)$/, "$1").replace(/(?:は|が|で|を|約)$/, "").trim();
  return DULL.test(name) ? "" : name;
}
function placeOf(line) {
  const name = trim(line.split("\n")[0].replace(STAMP, "")).replace(/(?:に?(?:到着|着いた|きた|来た)|で(?:トイレ|軽く|遅めの)?(?:休憩|ランチ|夜ご飯))$/, "");
  return trim(name.length > 14 ? name.split(/(?<=.{3})(?:で|に|へ|、)(?=.{3})/)[0] : name).slice(0, 28);
}

/** 店や場所に着いた、と読める行の、その場所の名前 */
function spotOf(line) {
  const spot = line.match(/^(?:AM|PM)?\d{1,2}(?::\d{2}|時(?!間))(?:頃|すぎ)?\s*(.+)/i)?.[1]
    ?? line.match(/^(.{2,16}?)で(?:遅めの|早めの|軽く)?(?:ランチ|モーニング|休憩|(?:夜|昼|朝|晩)?ご飯|お昼|夕飯|朝食|昼食|夕食)/)?.[1];
  return spot && !/^(?:から|に|まで|ちょい)|出発|起床|起き|目が覚|就寝|帰宅|支度|終わ|戻っ|入庫|入り!?$|突入|県境|通過|下車|から高速|渋滞|第?\d+話|話$/.test(spot) ? placeOf(spot) : "";
}

/**
 * その日の日記（時刻順の { id, time, text }）から出費を取り出す。
 * → [{ id, at: その日記の中での見分け「金額:何番目」, time, name, shop: 店や場所, yen, genre, doubt: 合計に入れない理由 }]
 */
export function readMoney(list) {
  const rows = [];
  let shop = null, said = null, group = []; // 直前の店、直前の文、直前にまとめて読んだ金額
  for (const e of list) {
    const count = new Map();
    const text = evenYen(e.text.normalize("NFKC")).replace(/Yahoo!/gi, "Yahoo").replace(/[¥\\]\s?(\d[\d,]*)/g, "$1円").replace(/(\d)\s*(?:えん|YEN)(?![ぁ-ん])/gi, "$1円");
    let run = []; // この日記の中で、続けて書いてある品
    const gassed = GAS.test(text);
    for (const raw of text.split("\n")) {
      // 「900円(500円×2-100円)」のかっこの中は、払った額の説明。「1200円(+300円)」は足した額なので残す
      const line = raw.replace(/(?<=円)\([^()+]*\)/g, (x) => " ".repeat(x.length));
      const all = [...line.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(万)?円/g)].filter((m) => m[2] || !m[1].includes(".")).map((m) => ({ yen: Math.round(Number(m[1].replace(/,/g, "")) * (m[2] ? 10000 : 1)), from: m.index, to: m.index + m[0].length }));
      const paid = all.filter((m, i) => {
        if (!m.yen || NOT_BEFORE.test(line.slice(0, m.from))) return false;
        const after = line.slice(m.to);
        if (NOT_AFTER.test(after) && !(GAS.test(line) && after[0] === "分")) return false; // 給油の「2000円分」は払った額
        // 給油のときの300円未満は、1リットルの値段。同じ記録にある「コーヒー150円」などは残す
        return !gassed || m.yen >= 300 || !/ガソリン|その他/.test(genreOf(nameOf(line.slice(i ? all[i - 1].to : 0, m.from))));
      });
      // 「コーヒー150円×2、ケーキ400円×2」は、品ごとに掛ける
      for (const m of paid) {
        const times = line.slice(m.to).match(/^\s*[×x*]\s*(\d{1,2})(?:\s*[個回枚本袋人つ冊泊名杯皿]|(?=[、。\s)+=]|$))/i);
        if (times) { m.yen *= Number(times[1]); m.to += times[0].length; }
      }
      if (!paid.length) {
        const spot = spotOf(line);
        if (spot) shop = { time: e.time, name: spot };
        if (line.trim() && !all.length) said = { id: e.id, time: e.time, name: placeOf(line) };
        continue;
      }
      const near = (x, within) => (x && minutes(e.time) - minutes(x.time) <= within ? x.name : "");
      const here = near(shop, NEAR), bought = BOUGHT.test(line);
      const summed = paid.length > 2 && paid.at(-1).yen === paid.slice(0, -1).reduce((a, m) => a + m.yen, 0); // 「A1000円、B500円、合計1500円」は品ごとに数える
      const doubt = DOUBT.find(([like, why, free]) => like.test(line) && !(free && bought) && !(summed && why === SUMMED))?.[1] ?? "";
      // 続けて書いた品の「計650円」「お会計450円」は、二重に数えない
      if (paid.length === 1 && !nameOf(line.slice(0, paid[0].from)) && run.some((_, i) => run.length - i > 1 && run.slice(i).reduce((a, r) => a + r.yen, 0) === paid[0].yen)) continue;
      const made = [];
      const add = (name, yen, why = doubt, of) => {
        const own = nameOf(name), nth = count.get(yen) ?? 0;
        count.set(yen, nth + 1);
        const gas = !own && GAS.test(line);
        const genre = gas || /^[\d.]+\s*(?:L|リットル)/i.test(own) ? "ガソリン" : genreOf(own, here, line);
        const row = { id: e.id, at: `${yen}:${nth}`, time: e.time, yen, genre, doubt: why, ...(of && { of }) };
        // 金額だけの記録は、店の名前か、すぐ前に書いた文を名前にする
        row.name = (genre === "ガソリン" ? "ガソリン" : own || (said?.id === e.id && said.name) || here || near(said, 20) || genreOf(line)).slice(0, 40);
        row.shop = genre === "交通" || genre === "ガソリン" || !here || row.name.includes(here) || here.includes(row.name) ? "" : here;
        made.push(row);
      };
      read(line, paid, add, { group, doubt });
      if (/^(?:高速|ガソリン)代/.test(nameOf(line.slice(0, paid[0].from))) && rows.some((r) => !r.doubt && r.genre === made[0]?.genre && !/駐車|駐輪|パーキング|電車|バス|切符|きっぷ|乗車|新幹線|特急|船|フェリー|タクシー|レンタ|飛行機|航空/.test(r.name))) for (const r of made) r.doubt ||= SUMMED;
      rows.push(...made);
      if (made.length) { group = made; run.push(...made.filter((r) => !r.doubt)); }
    }
  }
  for (const r of rows) if (r.of && r.of.every((yen) => rows.some((x) => x !== r && !x.doubt && x.yen === yen))) r.doubt = SUMMED;
  // 「みなみ150円」だけでは分からないが、同じ日に「みなみ料金所150円」とあれば交通
  for (const r of rows) if (r.genre === "その他" && rows.some((x) => x.genre === "交通" && x.name.startsWith(r.name))) r.genre = "交通";
  return rows;
}

/** 1行の中の金額を、出費1件ずつにして add へ渡す */
function read(line, paid, add, { group, doubt }) {
  const before = (m) => line.slice(0, m.from), first = paid[0], last = paid.at(-1);
  const sum = (of) => of.reduce((a, m) => a + m.yen, 0);
  if (doubt) return add(before(first) || line.slice(first.to), Math.max(...paid.map((m) => m.yen)));
  // 前の行に書いた品の合計だけを書いた行
  if (paid.length === 1 && group.length > 1 && first.yen === sum(group) && !nameOf(before(first))) return;
  // 「A1000円、B900円=1900円」は品ごとに。内訳と合わないときは合計だけ
  const equal = [...line.matchAll(/(?:[=→]\s*|→\s*(?:割引|値引|クーポン|セール|半額)[^\d、。円→]{0,6})\d/g)].at(-1);
  const bare = equal && paid.length === 1 && line.slice(0, equal.index).match(/\d{2,}(?=\s*(?:\+|$))/g); // 「高速500+700=1200円」
  if (bare?.length > 1) return add(line.slice(0, line.search(/\d{2,}\s*\+/)), first.yen, "", bare.map(Number));
  if (equal) {
    const total = paid.find((m) => m.from >= equal.index), parts = paid.filter((m) => m.from < equal.index);
    if (total && parts.length > 1 && sum(parts) === total.yen) {
      const nameless = !parts.some((m, i) => nameOf(line.slice(i ? parts[i - 1].to : 0, m.from)));
      if (nameless) return add("", total.yen, "", parts.map((m) => m.yen)); // 金額だけの足し算は、ほかの記録の合計のことが多い（あとで確かめる）
      return split(line, parts, add);
    }
    if (total) return add((parts.length ? before(parts[0]) : line.slice(0, line.search(/[=→]/))).replace(/[\d,×x*\s]+$/i, ""), total.yen);
  }
  if (paid.length === 1) {
    const after = line.slice(first.to), times = after.match(/^\s*(?:[×x*]|で)\s*(\d{1,2})\s*(?:[個回枚本袋人つ冊]|$)/i);
    const one = /(?:^|\D)1[個回枚本袋人つ冊]\s*$/.test(before(first));
    if (times && (one || !after.trim().startsWith("で"))) return add(before(first).replace(/1[個回枚本袋人つ冊]\s*$/, ""), first.yen * Number(times[1]));
    return add(nameOf(before(first)) ? before(first) : after, first.yen);
  }
  // ポイントやクーポンを使った買い物は、最後に書いた額
  if (/ポイント|クーポン|割引|値引|オフ|OFF/.test(line) && (BOUGHT.test(line) || /使って|使った/.test(line))) return add(before(first), last.yen);
  split(line, paid, add);
}
function split(line, paid, add) {
  if (paid.length > 2 && paid.at(-1).yen === paid.slice(0, -1).reduce((a, m) => a + m.yen, 0)) paid = paid.slice(0, -1); // 「宿5000円+朝食800円で5800円」の合計は数えない
  let from = 0, name = "";
  for (const m of paid) {
    name = nameOf(line.slice(from, m.from)) || name;
    add(name, m.yen);
    from = m.to;
  }
}
