-- 「にっき」を端末間で同期するための表と、写真の置き場所
--
-- 実行: Supabase のダッシュボード → SQL Editor に貼り付けて実行する。何度実行しても同じ結果になる。
--       nikki_ で始まる表を2つ、関数を1つ、写真の置き場所を1つ足す。ほかの表・行は変更しない。
--
-- 中身は端末で暗号化してから届くので、ここからは読めない。見えるのは、件数・大きさ・変えた時刻だけ。

-- 日記・まとめ・スポット1件＝1行。消したものも「消した」という中身の行として残す
-- （行を消すと、別の端末に残っている古い内容が次の同期で戻ってきてしまうため）
create table if not exists public.nikki_items (
  user_id uuid not null references auth.users on delete cascade,
  item_id text not null,        -- もとの id から作った、逆算できない印
  edited_at bigint not null,    -- 端末で変えた時刻（ミリ秒）。あとから変えたほうが勝つ
  data text not null,           -- 暗号化した中身
  updated_at timestamptz not null default now(), -- サーバーに書かれた時刻。端末は前回のあとの行だけを取りにくる
  primary key (user_id, item_id)
);
create index if not exists nikki_items_changed on public.nikki_items (user_id, updated_at, item_id);

-- 日記の鍵を、合言葉で包んだもの。合言葉そのものは、どこにも送らない
create table if not exists public.nikki_keys (
  user_id uuid primary key references auth.users on delete cascade,
  key_id text not null,
  sealed jsonb not null,
  updated_at timestamptz not null default now()
);

-- 古い内容での上書きは受け付けず、元の行を残す
create or replace function public.nikki_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.edited_at < old.edited_at then
    return old;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
drop trigger if exists nikki_items_touch on public.nikki_items;
create trigger nikki_items_touch before insert or update on public.nikki_items
  for each row execute function public.nikki_touch();

-- 自分の行だけ読み書きできる（ログインしていない人は何も読めない）
alter table public.nikki_items enable row level security;
drop policy if exists "own nikki items" on public.nikki_items;
create policy "own nikki items" on public.nikki_items
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.nikki_keys enable row level security;
drop policy if exists "own nikki keys" on public.nikki_keys;
create policy "own nikki keys" on public.nikki_keys
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.nikki_items, public.nikki_keys from anon;
grant select, insert, update, delete on public.nikki_items, public.nikki_keys to authenticated;

-- 写真（暗号化済み）の置き場所。公開しない。「自分の id/…」の下だけ読み書きできる
insert into storage.buckets (id, name, public, file_size_limit)
values ('nikki-photos', 'nikki-photos', false, 10485760)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "own nikki photos" on storage.objects;
create policy "own nikki photos" on storage.objects
  for all to authenticated
  using (bucket_id = 'nikki-photos' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'nikki-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
