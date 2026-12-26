-- 「にっき」の写真を Google ドライブに置くための、つなぎの情報の置き場所
--
-- 実行: Supabase のダッシュボード → SQL Editor に貼り付けて実行する。何度実行しても同じ結果になる。
--       nikki_drive という表を1つ足すだけで、ほかの表・行は変更しない。

-- Google から受け取った「あとから使い直すための札」。使えるのは、このアプリが作ったファイルだけ
create table if not exists public.nikki_drive (
  user_id uuid primary key references auth.users on delete cascade,
  refresh_token text not null,
  updated_at timestamptz not null default now()
);

-- 決まり（policy）を1つも作らないので、ログインしていてもアプリからは直接読めない。
-- 読み書きするのは、サーバー側の関数（functions/nikki-drive）だけ
alter table public.nikki_drive enable row level security;
revoke all on public.nikki_drive from anon, authenticated;
grant select, insert, update, delete on public.nikki_drive to service_role;
