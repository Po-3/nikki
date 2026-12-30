// 日記の文の💩を数える。💩の入った日記1件を1回とし、「出なかった」などは数えない。端末の中だけで行い、文はどこへも送らない

export const POOP = "💩";

// 出たと言いきっている書き方。「なかなか出なかったけど出た」「少ししか出なかった」は、出たほうに数える
const CAME = /^(?:やっと|ようやく)|(?:出|で)(?:た(?![いがくっめ]|と思)|ました|て(?:る|い[るた]|きた|来た|しまった)|ちゃった|まくり|[切き](?:った|れた))|しか(?:出|で)|(?:あまり|あんまり|そんなに|たくさんは?|全部は?)(?:出|で)な|すっきり|スッキリ|快便|下痢|ゲリ|軟便/;
const NOT = /して(?:い)?な[いか]|でき(?:な|ず)|[行い]け(?:な|ず)|[行い]って(?:い)?な|無理|ダメ|だめ|出たい|(?:出|で)(?:な(?:い|か(?:っ)?た|く|さ[すそ]|きゃ)|ず|ませ|て(?:い)?(?:ない|なかった|ません)|ね[えぇー]|そう|へん|えへん|ら(?:ん|へん)|ん(?:かった|わ|な|ね|$|[、。！!？?]))|出せ(?:な|ず|ん|ま)|(?:し|[行い]き|出し)たい|がまん|我慢|便秘(?!解消|が?治)|不発|空振り|からぶり|未遂|おなら(?:だけ|のみ)/;
const NONE = /^[、。\s]*[はがも]?(?:な[しい]|ナシ|無[しい]|なかった|ゼロ|0(?![\d:.時])|まだ|せず|しな[いか]|来な[いか]|こな[いか])/;

/** 💩のうしろに書いたことで決める。何も書いていなければ、前に書いたことで決める */
function counts(before, after) {
  if (CAME.test(after)) return true;
  if (NOT.test(after) || NONE.test(after)) return false;
  return /(?:やっと|ようやく|ついに|とうとう|薬)[^。]*$/.test(before) || CAME.test(before) || !NOT.test(before.replace(/.*(?:けど|けれど|のに)/, ""));
}

/** 1件の日記の💩を数えるか。💩がなければ undefined。💩のある行だけを見るので、ほかの行の「バスが出なかった」などには惑わされない */
export function readPoop(text) {
  if (!text.includes(POOP)) return undefined;
  return text.normalize("NFKC").split("\n").some((line) => {
    const parts = line.replace(/[ \t]/g, "").split(/(?:💩)+/u);
    return parts.slice(1).some((after, i) => counts(parts[i], after));
  });
}

// 量。書いていなければ undefined（1 少し・2 ふつう・3 たっぷり）
export const AMOUNTS = ["", "少し", "ふつう", "たっぷり"];
const LITTLE = /(?:少し|すこし|ちょっと|ちょい|ちょびっと|ちょろ(?:っと)?|わずか)(?!時間|お?腹|おなか|痛|苦|前|後|し(?:て|たら))|少量|少なめ|少ない|微量|あまり(?:出|で)な|あんまり(?:出|で)な|そんなに(?:出|で)な/;
const LOTS = /たっぷり|いっぱい|たくさん|沢山|大量|どっさり|もりもり|モリモリ|がっつり|ドカン|どかん|多め|多い|山盛り|すごい量/;
const USUAL = /ふつう|普通|いつも(?:の|通り|どおり|くらい|ぐらい)|そこそこ|まあまあ/;
const OTHER = /(?:たっぷり|いっぱい|たくさん|沢山|少し|すこし|ちょっと)(?=食|飲|歩|寝|休|走|買|遊|待)/g; // 💩の量ではなく、ほかのことの量
const amountIn = (s, t = s.replace(OTHER, "")) => (LITTLE.test(t) ? 1 : LOTS.test(t) ? 3 : USUAL.test(t) ? 2 : undefined);
export function readAmount(text) {
  for (const line of text.normalize("NFKC").split(/[\n。]/)) {
    if (!line.includes(POOP)) continue;
    const [before, ...after] = line.replace(/[ \t]/g, "").split(/(?:💩)+/u);
    const found = amountIn(after.join("、")) ?? amountIn(before);
    if (found) return found;
  }
  return undefined;
}

/** 1日分の量を、ひとことで言う。「3回・少しずつ」 */
export function sayDay(amounts) {
  const n = amounts.length, all = (a) => amounts.every((x) => x === a);
  if (n === 1) return `1回${amounts[0] ? `・${AMOUNTS[amounts[0]]}` : ""}`;
  if (all(1)) return `${n}回・少しずつ`;
  if (all(2)) return `${n}回・ふつう`;
  if (all(3)) return `${n}回とも、たっぷり`;
  const known = amounts.some(Boolean), parts = [3, 2, 1, undefined].map((a) => [a, amounts.filter((x) => x === a).length]).filter(([a, k]) => k && (a || known)).map(([a, k]) => `${a ? AMOUNTS[a] : "量なし"}${k}`);
  return `${n}回${parts.length ? `・${parts.join("、")}` : ""}`;
}
