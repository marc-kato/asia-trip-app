-- ============================================================================
-- Asia 2027 Group Travel App — Supabase Postgres Schema & RLS
-- Follows Supabase & Postgres Best Practices:
--   - bigint generated always as identity primary keys
--   - text, timestamptz, date, double precision, jsonb column types
--   - explicit indexes on all foreign keys and RLS lookup columns
--   - private schema helper functions (not exposed via Data API)
--   - RLS enabled on every public table with TO authenticated + (select ...)
-- ============================================================================

-- 1. Non-exposed private schema for RLS helper functions
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- 2. Tables (public schema)

create table if not exists public.travelers (
  id bigint generated always as identity primary key,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  email text unique,
  display_name text not null unique,
  initials text not null,
  color text not null default '#0f766e',
  role text not null default 'editor' check (role in ('admin', 'editor', 'viewer')),
  created_at timestamptz not null default now()
);

create index if not exists travelers_auth_user_id_idx on public.travelers (auth_user_id);
create index if not exists travelers_lower_email_idx on public.travelers (lower(email));

create table if not exists public.cities (
  id bigint generated always as identity primary key,
  slug text not null unique,
  name text not null,
  country text not null,
  sort_order integer not null default 0,
  start_date date not null,
  end_date date not null,
  center_lat double precision not null,
  center_lng double precision not null,
  scope text not null default 'all' check (scope in ('all', 'individual')),
  traveler_ids bigint[] not null default '{}',
  transit_tips text,
  exchange_tips text,
  created_at timestamptz not null default now()
);

create table if not exists public.stays (
  id bigint generated always as identity primary key,
  city_id bigint not null references public.cities (id) on delete cascade,
  name text not null,
  address text,
  lat double precision,
  lng double precision,
  check_in date not null,
  check_out date not null,
  traveler_ids bigint[] not null default '{}',
  notes text,
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists stays_city_id_idx on public.stays (city_id);
create index if not exists stays_created_by_idx on public.stays (created_by);

create table if not exists public.itinerary_items (
  id bigint generated always as identity primary key,
  city_id bigint references public.cities (id) on delete cascade,
  item_date date,
  time_label text,
  sort_order integer not null default 0,
  title text not null,
  category text not null default 'activity'
    check (category in ('transit', 'food', 'bars', 'sight', 'special', 'activity')),
  transit_mode text
    check (transit_mode is null or transit_mode in ('plane', 'car', 'train', 'boat')),
  status text not null default 'tentative'
    check (status in ('confirmed', 'tentative', 'idea')),
  scope text not null default 'all'
    check (scope in ('all', 'individual')),
  traveler_ids bigint[] not null default '{}',
  location_name text,
  lat double precision,
  lng double precision,
  notes text,
  url text,
  rsvp_ids bigint[] not null default '{}',
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists itinerary_items_city_date_idx on public.itinerary_items (city_id, item_date);
create index if not exists itinerary_items_created_by_idx on public.itinerary_items (created_by);
create index if not exists itinerary_items_scope_idx on public.itinerary_items (scope);

create table if not exists public.flights (
  id bigint generated always as identity primary key,
  route text not null,
  flight_date date not null,
  airline text not null,
  flight_no text,
  depart_label text not null,
  arrive_label text not null,
  seats jsonb not null default '[]'::jsonb,
  baggage_note text,
  notes text,
  sort_order integer not null default 0,
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists flights_flight_date_idx on public.flights (flight_date);
create index if not exists flights_created_by_idx on public.flights (created_by);

create table if not exists public.docs_and_lists (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('visa', 'shopping', 'ticket', 'note')),
  city_id bigint references public.cities (id) on delete set null,
  title text not null,
  due_date date,
  url text,
  notes text,
  track_per_person boolean not null default true,
  traveler_ids bigint[] not null default '{}',
  responsible_ids bigint[] not null default '{}',
  checked_by bigint[] not null default '{}',
  sort_order integer not null default 0,
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists docs_and_lists_city_id_idx on public.docs_and_lists (city_id);
create index if not exists docs_and_lists_kind_idx on public.docs_and_lists (kind);
create index if not exists docs_and_lists_created_by_idx on public.docs_and_lists (created_by);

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

create table if not exists public.travel_days (
  id bigint generated always as identity primary key,
  day_date date not null unique,
  time_label text,
  sort_order integer not null default 0,
  title text not null,
  notes text,
  icon text check (icon is null or icon in ('plane', 'car', 'train', 'boat')),
  scope text not null default 'all' check (scope in ('all', 'individual')),
  traveler_ids bigint[] not null default '{}',
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists travel_days_created_by_idx on public.travel_days (created_by);
create index if not exists travel_days_scope_idx on public.travel_days (scope);

-- 3. Automatic updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists stays_set_updated_at on public.stays;
create trigger stays_set_updated_at
  before update on public.stays
  for each row execute function public.set_updated_at();

drop trigger if exists itinerary_items_set_updated_at on public.itinerary_items;
create trigger itinerary_items_set_updated_at
  before update on public.itinerary_items
  for each row execute function public.set_updated_at();

drop trigger if exists flights_set_updated_at on public.flights;
create trigger flights_set_updated_at
  before update on public.flights
  for each row execute function public.set_updated_at();

drop trigger if exists docs_and_lists_set_updated_at on public.docs_and_lists;
create trigger docs_and_lists_set_updated_at
  before update on public.docs_and_lists
  for each row execute function public.set_updated_at();

drop trigger if exists check_ins_set_updated_at on public.check_ins;
create trigger check_ins_set_updated_at
  before update on public.check_ins
  for each row execute function public.set_updated_at();

drop trigger if exists travel_days_set_updated_at on public.travel_days;
create trigger travel_days_set_updated_at
  before update on public.travel_days
  for each row execute function public.set_updated_at();

-- 4. Private RLS helper functions (avoids infinite recursion on public.travelers)
--    Always checks auth.uid() is not null and matches allowlisted email or auth_user_id.

create or replace function private.current_traveler_id()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select t.id
  from public.travelers t
  where (select auth.uid()) is not null
    and (
      t.auth_user_id = (select auth.uid())
      or (
        t.email is not null
        and lower(t.email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
      )
    )
  limit 1;
$$;

create or replace function private.is_trip_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.current_traveler_id() is not null;
$$;

create or replace function private.is_trip_editor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.travelers t
    where t.id = private.current_traveler_id()
      and t.role in ('admin', 'editor')
  );
$$;

create or replace function private.is_trip_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.travelers t
    where t.id = private.current_traveler_id()
      and t.role = 'admin'
  );
$$;

create or replace function private.current_traveler_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select t.role
  from public.travelers t
  where t.id = private.current_traveler_id()
  limit 1;
$$;

revoke execute on function private.current_traveler_id() from public, anon;
revoke execute on function private.is_trip_member() from public, anon;
revoke execute on function private.is_trip_editor() from public, anon;
revoke execute on function private.is_trip_admin() from public, anon;
revoke execute on function private.current_traveler_role() from public, anon;

grant execute on function private.current_traveler_id() to authenticated;
grant execute on function private.is_trip_member() to authenticated;
grant execute on function private.is_trip_editor() to authenticated;
grant execute on function private.is_trip_admin() to authenticated;
grant execute on function private.current_traveler_role() to authenticated;

-- 5. Least-privilege table grants (no anon access at all)
revoke all on public.travelers, public.cities, public.stays, public.itinerary_items, public.flights, public.docs_and_lists, public.check_ins, public.travel_days from anon;

grant select, insert, update, delete on public.travelers, public.cities, public.stays, public.itinerary_items, public.flights, public.docs_and_lists, public.check_ins, public.travel_days to authenticated;
grant usage, select on all sequences in schema public to authenticated;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;

-- 6. Enable RLS on every exposed table
alter table public.travelers enable row level security;
alter table public.cities enable row level security;
alter table public.stays enable row level security;
alter table public.itinerary_items enable row level security;
alter table public.flights enable row level security;
alter table public.docs_and_lists enable row level security;
alter table public.check_ins enable row level security;
alter table public.travel_days enable row level security;

-- 7. RLS Policies

-- travelers: members can see group roster; admins can manage roster; members can link their own auth_user_id
drop policy if exists "travelers_select_members" on public.travelers;
create policy "travelers_select_members" on public.travelers
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "travelers_insert_admin" on public.travelers;
create policy "travelers_insert_admin" on public.travelers
  for insert to authenticated
  with check ((select private.is_trip_admin()));

drop policy if exists "travelers_update_admin_or_self" on public.travelers;
create policy "travelers_update_admin_or_self" on public.travelers
  for update to authenticated
  using (
    (select private.is_trip_admin())
    or id = (select private.current_traveler_id())
  )
  with check (
    (select private.is_trip_admin())
    or (
      id = (select private.current_traveler_id())
      and role = (select private.current_traveler_role())
    )
  );

drop policy if exists "travelers_delete_admin" on public.travelers;
create policy "travelers_delete_admin" on public.travelers
  for delete to authenticated
  using ((select private.is_trip_admin()));

-- cities: members read, editors write
drop policy if exists "cities_select_members" on public.cities;
create policy "cities_select_members" on public.cities
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "cities_insert_editors" on public.cities;
create policy "cities_insert_editors" on public.cities
  for insert to authenticated
  with check ((select private.is_trip_editor()));

drop policy if exists "cities_update_editors" on public.cities;
create policy "cities_update_editors" on public.cities
  for update to authenticated
  using ((select private.is_trip_editor()))
  with check ((select private.is_trip_editor()));

drop policy if exists "cities_delete_admin" on public.cities;
drop policy if exists "cities_delete_editors" on public.cities;
create policy "cities_delete_editors" on public.cities
  for delete to authenticated
  using ((select private.is_trip_editor()));

-- stays: members read, editors insert/update/delete
drop policy if exists "stays_select_members" on public.stays;
create policy "stays_select_members" on public.stays
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "stays_insert_editors" on public.stays;
create policy "stays_insert_editors" on public.stays
  for insert to authenticated
  with check ((select private.is_trip_editor()));

drop policy if exists "stays_update_editors" on public.stays;
create policy "stays_update_editors" on public.stays
  for update to authenticated
  using ((select private.is_trip_editor()))
  with check ((select private.is_trip_editor()));

drop policy if exists "stays_delete_editors" on public.stays;
create policy "stays_delete_editors" on public.stays
  for delete to authenticated
  using ((select private.is_trip_editor()));

-- itinerary_items: members read; editors can add/edit/delete both group ('all') and individual items
drop policy if exists "itinerary_select_members" on public.itinerary_items;
create policy "itinerary_select_members" on public.itinerary_items
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "itinerary_insert_editors" on public.itinerary_items;
create policy "itinerary_insert_editors" on public.itinerary_items
  for insert to authenticated
  with check ((select private.is_trip_editor()));

drop policy if exists "itinerary_update_editors" on public.itinerary_items;
create policy "itinerary_update_editors" on public.itinerary_items
  for update to authenticated
  using ((select private.is_trip_editor()))
  with check ((select private.is_trip_editor()));

drop policy if exists "itinerary_delete_editors" on public.itinerary_items;
create policy "itinerary_delete_editors" on public.itinerary_items
  for delete to authenticated
  using ((select private.is_trip_editor()));

-- flights: members read, editors write
drop policy if exists "flights_select_members" on public.flights;
create policy "flights_select_members" on public.flights
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "flights_insert_editors" on public.flights;
create policy "flights_insert_editors" on public.flights
  for insert to authenticated
  with check ((select private.is_trip_editor()));

drop policy if exists "flights_update_editors" on public.flights;
create policy "flights_update_editors" on public.flights
  for update to authenticated
  using ((select private.is_trip_editor()))
  with check ((select private.is_trip_editor()));

drop policy if exists "flights_delete_editors" on public.flights;
create policy "flights_delete_editors" on public.flights
  for delete to authenticated
  using ((select private.is_trip_editor()));

-- docs_and_lists:
--   - all trip members can view shared docs ('visa', 'note') and any traveler's shopping list
--   - shopping list edits are restricted to the list owner (created_by) or an admin
drop policy if exists "docs_select_members" on public.docs_and_lists;
create policy "docs_select_members" on public.docs_and_lists
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "docs_insert_editors" on public.docs_and_lists;
create policy "docs_insert_editors" on public.docs_and_lists
  for insert to authenticated
  with check (
    (kind <> 'shopping' and (select private.is_trip_editor()))
    or (
      kind = 'shopping'
      and (
        created_by = (select private.current_traveler_id())
        or (select private.is_trip_admin())
      )
    )
  );

drop policy if exists "docs_update_editors" on public.docs_and_lists;
create policy "docs_update_editors" on public.docs_and_lists
  for update to authenticated
  using (
    (kind <> 'shopping' and (select private.is_trip_member()))
    or (
      kind = 'shopping'
      and (
        created_by = (select private.current_traveler_id())
        or (select private.is_trip_admin())
      )
    )
  )
  with check (
    (kind <> 'shopping' and (select private.is_trip_member()))
    or (
      kind = 'shopping'
      and (
        created_by = (select private.current_traveler_id())
        or (select private.is_trip_admin())
      )
    )
  );

drop policy if exists "docs_delete_editors" on public.docs_and_lists;
create policy "docs_delete_editors" on public.docs_and_lists
  for delete to authenticated
  using (
    (kind <> 'shopping' and (select private.is_trip_editor()))
    or (
      kind = 'shopping'
      and (
        created_by = (select private.current_traveler_id())
        or (select private.is_trip_admin())
      )
    )
  );

-- check_ins: all trip members can view where everyone checked in; each traveler manages their own row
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

-- travel_days: members read, editors insert/update/delete custom non-city day cards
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
