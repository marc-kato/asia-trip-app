-- ============================================================================
-- Migration 023: Ground & Water Transport Bookings (public.transport_bookings)
-- Supports Bus, Boat / Ferry, Car Rental, and Train bookings in the Travel tab.
-- Purely additive & backwards-compatible: older clients ignore this table.
-- Safe rollback: drop table if exists public.transport_bookings;
-- Run once in Supabase SQL Editor.
-- ============================================================================

create table if not exists public.transport_bookings (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('bus', 'boat', 'car_rental', 'train')),
  city_id bigint references public.cities (id) on delete set null,
  title text not null,
  provider text,
  reference_no text,
  start_date date not null,
  end_date date,
  start_time_label text,
  end_time_label text,
  origin_label text,
  destination_label text,
  origin_lat double precision,
  origin_lng double precision,
  seat_or_vehicle text,
  traveler_ids bigint[] not null default '{}',
  url text check (url is null or url ~* '^https?://'),
  notes text,
  sort_order integer not null default 0,
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint transport_bookings_date_order_check check (
    end_date is null or end_date >= start_date
  ),
  constraint transport_bookings_origin_coords_check check (
    (origin_lat is null) = (origin_lng is null)
    and (origin_lat is null or (origin_lat between -90 and 90 and origin_lng between -180 and 180))
  )
);

create index if not exists transport_bookings_start_date_idx
  on public.transport_bookings (start_date);
create index if not exists transport_bookings_city_id_idx
  on public.transport_bookings (city_id);
create index if not exists transport_bookings_kind_idx
  on public.transport_bookings (kind);
create index if not exists transport_bookings_created_by_idx
  on public.transport_bookings (created_by);

drop trigger if exists transport_bookings_set_updated_at on public.transport_bookings;
create trigger transport_bookings_set_updated_at
  before update on public.transport_bookings
  for each row execute function public.set_updated_at();

revoke all on public.transport_bookings from anon;
grant select, insert, update, delete on public.transport_bookings to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant all on public.transport_bookings to service_role;

alter table public.transport_bookings enable row level security;

drop policy if exists "transport_bookings_select_members" on public.transport_bookings;
create policy "transport_bookings_select_members" on public.transport_bookings
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "transport_bookings_insert_editors" on public.transport_bookings;
create policy "transport_bookings_insert_editors" on public.transport_bookings
  for insert to authenticated
  with check ((select private.is_trip_editor()));

drop policy if exists "transport_bookings_update_editors" on public.transport_bookings;
create policy "transport_bookings_update_editors" on public.transport_bookings
  for update to authenticated
  using ((select private.is_trip_editor()))
  with check ((select private.is_trip_editor()));

drop policy if exists "transport_bookings_delete_editors" on public.transport_bookings;
create policy "transport_bookings_delete_editors" on public.transport_bookings
  for delete to authenticated
  using ((select private.is_trip_editor()));

notify pgrst, 'reload schema';
