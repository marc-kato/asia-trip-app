-- ============================================================================
-- Migration 007: Add 1-tap Traveler Check-Ins ("here" vs "left" status)
-- Run once in Supabase SQL Editor.
-- ============================================================================

create table if not exists public.check_ins (
  traveler_id bigint primary key references public.travelers (id) on delete cascade,
  city_id bigint references public.cities (id) on delete set null,
  place_name text not null,
  lat double precision not null,
  lng double precision not null,
  status text not null default 'here' check (status in ('here', 'left')),
  note text,
  updated_at timestamptz not null default now()
);

create index if not exists check_ins_city_id_idx on public.check_ins (city_id);

drop trigger if exists check_ins_set_updated_at on public.check_ins;
create trigger check_ins_set_updated_at
  before update on public.check_ins
  for each row execute function public.set_updated_at();

revoke all on public.check_ins from anon;
grant select, insert, update, delete on public.check_ins to authenticated;
grant all on public.check_ins to service_role;

alter table public.check_ins enable row level security;

drop policy if exists "check_ins_select_members" on public.check_ins;
create policy "check_ins_select_members" on public.check_ins
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "check_ins_insert_self" on public.check_ins;
create policy "check_ins_insert_self" on public.check_ins
  for insert to authenticated
  with check (
    traveler_id = (select private.current_traveler_id())
    or (select private.is_trip_admin())
  );

drop policy if exists "check_ins_update_self" on public.check_ins;
create policy "check_ins_update_self" on public.check_ins
  for update to authenticated
  using (
    traveler_id = (select private.current_traveler_id())
    or (select private.is_trip_admin())
  )
  with check (
    traveler_id = (select private.current_traveler_id())
    or (select private.is_trip_admin())
  );

drop policy if exists "check_ins_delete_self" on public.check_ins;
create policy "check_ins_delete_self" on public.check_ins
  for delete to authenticated
  using (
    traveler_id = (select private.current_traveler_id())
    or (select private.is_trip_admin())
  );
