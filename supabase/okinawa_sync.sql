-- =====================================================================
-- 沖繩蜜月網站 · 兩人同步（共用「鳴日之心 家庭小窩」的 Supabase 專案）
-- 使用方式：Supabase → SQL Editor → 開新的空白查詢 → 整份貼上 → Run
-- 可以重複執行；不會動到家庭小窩原本的資料表。
--
-- 內容：
--   okinawa_entries   網站資料（日記、清單、記帳、行程調整…），一筆一個項目
--   okinawa-photos    私人照片 bucket（只用短時間簽名網址讀取）
-- 權限：只有同一個家庭（household_members）的成員能讀寫；
--       未登入（anon）完全沒有權限；身分欄位不能偽造或修改。
-- =====================================================================

-- ---------------------------------------------------------------------
-- 資料表
-- ---------------------------------------------------------------------
create table if not exists public.okinawa_entries (
  household_id uuid not null references public.households(id) on delete cascade,
  key          text not null,
  item_id      text not null default '',
  value        jsonb,
  deleted      boolean not null default false,
  created_by   uuid not null default auth.uid() references auth.users(id),
  updated_by   uuid references auth.users(id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (household_id, key, item_id)
);

-- 只接受網站實際會用到的資料種類
alter table public.okinawa_entries drop constraint if exists okinawa_entries_key_check;
alter table public.okinawa_entries add constraint okinawa_entries_key_check check (key in (
  'journal', 'done', 'itin', 'private', 'stamps', 'food.edits', 'food.fav', 'stay.edits',
  'car.check', 'todo.done', 'photos', 'packing', 'shopping', 'notes', 'contacts',
  'food.custom', 'food.deleted', 'packing.seeded', 'budget', 'files'
));
alter table public.okinawa_entries drop constraint if exists okinawa_entries_item_check;
alter table public.okinawa_entries add constraint okinawa_entries_item_check
  check (char_length(item_id) <= 200);
alter table public.okinawa_entries drop constraint if exists okinawa_entries_size_check;
alter table public.okinawa_entries add constraint okinawa_entries_size_check
  check (value is null or pg_column_size(value) <= 65536);

create index if not exists okinawa_entries_sync_idx
  on public.okinawa_entries (household_id, updated_at);

-- 寫入保護：建立者、時間由伺服器決定；識別欄位建立後不能改
create or replace function public.guard_okinawa_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    if new.household_id is distinct from old.household_id
       or new.key is distinct from old.key
       or new.item_id is distinct from old.item_id then
      raise exception 'okinawa entry identity cannot change';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := clock_timestamp();
  if new.deleted then
    new.value := null;
  end if;
  return new;
end;
$$;

drop trigger if exists okinawa_entries_guard on public.okinawa_entries;
create trigger okinawa_entries_guard
  before insert or update on public.okinawa_entries
  for each row execute function public.guard_okinawa_entry();

-- ---------------------------------------------------------------------
-- RLS：只有同一個家庭的成員
-- ---------------------------------------------------------------------
alter table public.okinawa_entries enable row level security;

drop policy if exists okinawa_entries_select on public.okinawa_entries;
create policy okinawa_entries_select on public.okinawa_entries for select to authenticated
  using (public.is_household_member(household_id));

drop policy if exists okinawa_entries_insert on public.okinawa_entries;
create policy okinawa_entries_insert on public.okinawa_entries for insert to authenticated
  with check (public.is_household_member(household_id));

drop policy if exists okinawa_entries_update on public.okinawa_entries;
create policy okinawa_entries_update on public.okinawa_entries for update to authenticated
  using (public.is_household_member(household_id))
  with check (public.is_household_member(household_id));

-- 刪除一律用「標記 deleted」，不開放真正刪除
drop policy if exists okinawa_entries_delete on public.okinawa_entries;

-- 授權：先全部收回，再逐欄給
revoke all on public.okinawa_entries from public, anon, authenticated;
grant select on public.okinawa_entries to authenticated;
grant insert (household_id, key, item_id, value, deleted) on public.okinawa_entries to authenticated;
-- 「新增或更新」(upsert) 會把識別欄位一起帶上，所以要給；改值的動作由上面的 trigger 擋掉
grant update (household_id, key, item_id, value, deleted) on public.okinawa_entries to authenticated;

revoke execute on function public.guard_okinawa_entry() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Storage：私人照片 bucket（網站會先壓縮成長邊 1600px 的 JPEG）
-- 路徑格式：<household_id>/<檔名>.jpg
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('okinawa-photos', 'okinawa-photos', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.can_access_okinawa_path(path text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_hid  text := split_part(path, '/', 1);
  v_file text := split_part(path, '/', 2);
begin
  if path is null
     or array_length(string_to_array(path, '/'), 1) <> 2
     or v_hid !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or v_file !~ '^[A-Za-z0-9_-]{1,100}\.(jpg|png|webp)$' then
    return false;
  end if;
  return public.is_household_member(v_hid::uuid);
end;
$$;

revoke execute on function public.can_access_okinawa_path(text) from public, anon;
grant execute on function public.can_access_okinawa_path(text) to authenticated;

drop policy if exists okinawa_photos_select on storage.objects;
create policy okinawa_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'okinawa-photos' and public.can_access_okinawa_path(name));
drop policy if exists okinawa_photos_insert on storage.objects;
create policy okinawa_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'okinawa-photos' and public.can_access_okinawa_path(name));
drop policy if exists okinawa_photos_update on storage.objects;
create policy okinawa_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'okinawa-photos' and public.can_access_okinawa_path(name))
  with check (bucket_id = 'okinawa-photos' and public.can_access_okinawa_path(name));
drop policy if exists okinawa_photos_delete on storage.objects;
create policy okinawa_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'okinawa-photos' and public.can_access_okinawa_path(name));
