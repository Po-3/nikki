// Overture Maps の店や施設の種類 → 日記の候補に出す名前。ここに無い種類（ATM・自販機・駐車場・会社の事務所など）は候補に出さない。
// 駅とバス停は OpenStreetMap のほうが正確なので、ここには入れない
const KINDS = {
  // 食べる・飲む
  ramen_restaurant: "ラーメン", sushi_restaurant: "寿司", japanese_restaurant: "和食", chinese_restaurant: "中華", italian_restaurant: "イタリア料理", french_restaurant: "フランス料理",
  barbecue_restaurant: "焼肉", steakhouse: "ステーキ", korean_restaurant: "韓国料理", indian_restaurant: "インド料理", thai_restaurant: "タイ料理", seafood_restaurant: "海鮮",
  burger_restaurant: "ハンバーガー", pizza_restaurant: "ピザ", chicken_restaurant: "鶏料理", restaurant: "食事", fast_food_restaurant: "食事", casual_eatery: "食事", food_court: "食事", food_truck_stand: "食事",
  sake_bar: "居酒屋", pub: "居酒屋", beer_garden: "居酒屋", alcoholic_beverage_venue: "お酒", bar: "居酒屋・バー", lounge: "バー", brewery: "お酒", winery: "お酒", distillery: "お酒",
  cafe: "カフェ", coffee_shop: "カフェ", tea_room: "カフェ", non_alcoholic_beverage_venue: "飲み物", smoothie_juice_bar: "飲み物", bakery: "パン", dessert_shop: "お菓子", candy_store: "お菓子",
  chocolatier: "お菓子", donut_shop: "お菓子", ice_cream_shop: "アイス", delicatessen: "お惣菜", food_and_drink: "食事",
  // 買う
  convenience_store: "コンビニ", grocery_store: "スーパー", liquor_store: "酒屋", souvenir_store: "おみやげ", bookstore: "本", florist: "花", pharmacy: "薬局", drugstore: "ドラッグストア", pharmacy_and_drug_store: "薬局",
  clothing_store: "服", shoe_store: "靴", eyewear_store: "めがね", furniture_store: "家具", mobile_phone_store: "携帯電話", department_store: "百貨店", shopping_mall: "ショッピングモール", auto_dealer: "車",
  farmers_market: "直売所", market: "市場", fashion_and_apparel_store: "服", food_and_beverage_store: "食品", electronics_store: "電器", second_hand_store: "リサイクル", hardware_home_and_garden_store: "日用品・工具",
  sporting_goods_store: "スポーツ用品", books_music_and_video_store: "本・音楽", toys_and_games_store: "おもちゃ", flowers_and_gifts_store: "花・贈り物", personal_care_and_beauty_store: "化粧品", animal_and_pet_store: "ペット",
  arts_crafts_and_hobby_store: "趣味の店", discount_store: "お店", specialty_store: "お店", warehouse_club_store: "お店", superstore: "スーパー", office_supply_store: "文具", vehicle_dealer: "車", vehicle_parts_store: "車",
  musical_instrument_and_pro_audio_store: "楽器", shopping: "お店",
  // 泊まる・入る
  hotel: "ホテル", inn: "旅館", resort: "ホテル", bed_and_breakfast: "宿", hostel: "宿", motel: "ホテル", campground: "キャンプ場", private_lodging: "宿", onsen: "温泉", public_bath_house: "温泉・銭湯", hot_springs: "温泉",
  // 見る・遊ぶ
  museum: "博物館・美術館", art_gallery: "ギャラリー", karaoke_venue: "カラオケ", music_venue: "ライブハウス", arcade: "ゲームセンター", movie_theater: "映画館", theatre_venue: "劇場", amusement_park: "遊園地", zoo: "動物園",
  aquarium: "水族館", stadium_arena: "競技場", event_venue: "催しの会場", fairgrounds: "催しの会場", historic_site: "史跡", monument: "記念碑", memorial_site: "記念碑", castle: "城", fort: "城", shrine: "神社",
  buddhist_place_of_worship: "お寺", place_of_worship: "神社・寺など", christian_place_of_worship: "教会", cultural_center: "文化施設", park: "公園", national_park: "公園", nature_reserve: "自然", garden: "庭園",
  gym: "ジム", fitness_studio: "ジム", golf_course: "ゴルフ", playground: "公園", sport_or_fitness_facility: "運動", swimming_pool: "プール", skating_rink: "スケート", recreational_trail_or_path: "散歩道",
  mountain: "山", beach: "浜", waterfall: "滝", lake: "湖", island: "島", bridge: "橋", visitor_center: "観光案内",
  // 暮らし
  hair_salon: "美容室", beauty_salon: "美容", barber: "理容室", nail_salon: "ネイル", spa: "リラクゼーション", massage_therapy: "マッサージ", personal_or_beauty_service: "美容", veterinarian: "動物病院",
  dental_clinic: "歯科", hospital: "病院", doctors_office: "医院", primary_care_or_general_clinic: "医院", pediatric_clinic: "小児科", vision_or_eye_care_clinic: "眼科", specialized_health_care: "医院", health_care: "医院",
  outpatient_care_facility: "医院", surgery: "医院", complementary_and_alternative_medicine: "整体・鍼灸", laundry_service: "クリーニング", car_rental_service: "レンタカー",
  gas_station: "ガソリンスタンド", fueling_station: "ガソリンスタンド", automotive_repair: "車の整備", automotive_service: "車の整備", bank_or_credit_union: "銀行", library: "図書館", town_hall: "役所", community_center: "公民館・会館",
  police_station: "警察", fire_station: "消防署", college_university: "大学",
};
// データでは「和食」などとまとめられていても、名前で分かるもの
const BY_NAME = [[/ラーメン|らーめん|らぁめん|らぁ麺|らー麺|拉麺|中華そば|つけ麺|油そば|まぜそば/, "ラーメン"], [/うどん/, "うどん"], [/蕎麦|そば(?!か)/, "そば"], [/寿司|すし|鮨/, "寿司"], [/焼肉|焼き肉/, "焼肉"], [/居酒屋|酒場/, "居酒屋"], [/とんかつ/, "とんかつ"]];
const FOOD = new Set(["食事", "和食", "中華", "海鮮", "鶏料理", "お惣菜"]);

/** 候補に出さない種類なら null */
export function placeKind(primary, basic, name) {
  if (/駐[輪車]場|バス停|停留所|ATM|出張所$/.test(name)) return null; // 種類の付け間違い
  const kind = KINDS[primary] ?? KINDS[basic];
  return kind && FOOD.has(kind) ? foodKind(name) ?? kind : kind ?? null;
}
export const foodKind = (name) => BY_NAME.find(([like]) => like.test(name))?.[1];
