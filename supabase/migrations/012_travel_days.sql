-- ============================================================================
-- Migration 012: Custom non-city Travel Day cards (public.travel_days)
-- Allows adding, editing, and removing custom day cards (title, notes, icon,
-- and traveler scope) on All Trip for dates not tied to a city.
-- Run once in Supabase SQL Editor.
-- ============================================================================

create table if not exists public.travel_days (
  id bigint generated always as identity primary key,
  day_date date not null unique,
  title text not null,
  notes text,
  icon text check (icon is null or icon in ('plane', 'car', 'train', 'boat')),
  scope text not null default 'all' check (scope in ('all', 'individual')),
  traveler_ids bigint[] not null default '{}',
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.travel_days
  drop constraint if exists travel_days_icon_check;

alter table public.travel_days
  add constraint travel_days_icon_check
  check (icon is null or icon in ('plane', 'car', 'train', 'boat'));

create index if not exists travel_days_created_by_idx on public.travel_days (created_by);
create index if not exists travel_days_scope_idx on public.travel_days (scope);

drop trigger if exists travel_days_set_updated_at on public.travel_days;
create trigger travel_days_set_updated_at
  before update on public.travel_days
  for each row execute function public.set_updated_at();

revoke all on public.travel_days from anon;
grant select, insert, update, delete on public.travel_days to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on public.travel_days to service_role;

alter table public.travel_days enable row level security;

drop policy if exists "travel_days_select_members" on public.travel_days;
create policy "travel_days_select_members" on public.travel_days
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "travel_days_insert_editors" on public.travel_days;
create policy "travel_days_insert_editors" on public.travel_days
  for insert to authenticated
  with check ((select private.is_trip_editor()));

drop policy if exists "travel_days_update_editors" on public.travel_days;
create policy "travel_days_update_editors" on public.travel_days
  for update to authenticated
  using ((select private.is_trip_editor()))
  with check ((select private.is_trip_editor()));

drop policy if exists "travel_days_delete_editors" on public.travel_days;
create policy "travel_days_delete_editors" on public.travel_days
  for delete to authenticated
  using ((select private.is_trip_editor()));

notify pgrst, 'reload schema';
