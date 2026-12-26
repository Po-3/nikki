// クラウド同期の接続先（ikitai と同じ Supabase プロジェクト）。どちらも公開してよい値で、
// 読み書きできる範囲はサーバー側の決まり（自分の行だけ。supabase/nikki_sync.sql）で守る。日記の中身は暗号化して預ける。
export const SUPABASE_URL = "https://kcoelobbnorqbotnrqcy.supabase.co";
export const SUPABASE_KEY = "sb_publishable_OdCkzBcoZPb06olkGGqYkg_4oJM07Ru";

// 写真の置き場所にする Google ドライブ。番号は公開してよい値（秘密の値は Supabase の Secrets にだけ置く）。
// 空のあいだは、ドライブの画面を出さず、写真は今までどおり Supabase に置く
export const GOOGLE_CLIENT_ID = "452240763118-3j6q0ouguie4umanrm4v5plpglpm538b.apps.googleusercontent.com";
export const GOOGLE_API = "https://www.googleapis.com";
export const GOOGLE_LOGIN = "https://accounts.google.com/o/oauth2/v2/auth";
