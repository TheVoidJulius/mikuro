-- Mikuro (paper-trading app): one row of synced settings per signed-in user.
-- Holds alerts, the practice account, Mikuro's diary and the theme. No exchange keys, ever.
create table public.mikuro_user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint mikuro_user_data_size check (pg_column_size(data) < 512000)
);

comment on table public.mikuro_user_data is 'Mikuro app: per-user synced alerts, practice account, diary and settings.';

alter table public.mikuro_user_data enable row level security;

create policy "Mikuro users read their own data" on public.mikuro_user_data
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Mikuro users create their own data" on public.mikuro_user_data
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Mikuro users update their own data" on public.mikuro_user_data
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "Mikuro users delete their own data" on public.mikuro_user_data
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.mikuro_user_data from anon;
grant select, insert, update, delete on public.mikuro_user_data to authenticated;

create or replace function public.mikuro_touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger mikuro_user_data_touch before update on public.mikuro_user_data
  for each row execute function public.mikuro_touch_updated_at();
