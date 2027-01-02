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

create unique index if not exists travelers_lower_email_uidx
  on public.travelers (lower(email))
  where email is not null;

create table if not exists public.cities (
  id bigint generated always as identity primary key,
  slug text not null unique,
  name text not null,
  country text not null,
  sort_order integer not null default 0,
  start_date date not null,
  end_date date not null,
  center_lat double precision not null check (center_lat between -90 and 90),
  center_lng double precision not null check (center_lng between -180 and 180),
  scope text not null default 'all' check (scope in ('all', 'individual')),
  traveler_ids bigint[] not null default '{}',
  transit_tips text,
  exchange_tips text,
  created_at timestamptz not null default now(),
  constraint cities_date_order_check check (end_date >= start_date)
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
  updated_at timestamptz not null default now(),
  constraint stays_date_order_check check (check_out >= check_in),
  constraint stays_coords_check check (
    (lat is null) = (lng is null)
    and (lat is null or (lat between -90 and 90 and lng between -180 and 180))
  )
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
    check (category in ('transit', 'food', 'coffee', 'bars', 'sight', 'special', 'activity')),
  transit_mode text
    check (transit_mode is null or transit_mode in ('plane', 'car', 'train', 'boat')),
  status text not null default 'idea'
    check (status in ('confirmed', 'idea')),
  scope text not null default 'all'
    check (scope in ('all', 'individual')),
  traveler_ids bigint[] not null default '{}',
  location_name text,
  lat double precision,
  lng double precision,
  locations jsonb not null default '[]'::jsonb,
  notes text,
  url text check (url is null or url ~* '^https?://'),
  rsvp_ids bigint[] not null default '{}',
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint itinerary_items_coords_check check (
    (lat is null) = (lng is null)
    and (lat is null or (lat between -90 and 90 and lng between -180 and 180))
  ),
  constraint itinerary_items_locations_is_array_check check (
    jsonb_typeof(locations) = 'array'
  )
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
  legs jsonb not null default '[]'::jsonb,
  seats jsonb not null default '[]'::jsonb,
  baggage_note text,
  notes text,
  sort_order integer not null default 0,
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint flights_legs_is_array_check check (
    jsonb_typeof(legs) = 'array'
  ),
  constraint flights_seats_is_array_check check (
    jsonb_typeof(seats) = 'array'
  )
);

create index if not exists flights_flight_date_idx on public.flights (flight_date);
create index if not exists flights_created_by_idx on public.flights (created_by);

create table if not exists public.docs_and_lists (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('visa', 'shopping', 'ticket', 'note')),
  city_id bigint references public.cities (id) on delete set null,
  title text not null,
  due_date date,
  remind_date date,
  remind_time text check (remind_time is null or remind_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  url text check (url is null or url ~* '^https?://'),
  notes text,
  track_per_person boolean not null default true,
  traveler_ids bigint[] not null default '{}',
  responsible_ids bigint[] not null default '{}',
  checked_by bigint[] not null default '{}',
  sort_order integer not null default 0,
  created_by bigint references public.travelers (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint docs_and_lists_remind_time_requires_date_check check (
    remind_time is null or remind_date is not null
  )
);

create index if not exists docs_and_lists_city_id_idx on public.docs_and_lists (city_id);
create index if not exists docs_and_lists_kind_idx on public.docs_and_lists (kind);
create index if not exists docs_and_lists_created_by_idx on public.docs_and_lists (created_by);
create index if not exists docs_and_lists_remind_date_idx
  on public.docs_and_lists (remind_date)
  where remind_date is not null;

create table if not exists public.check_ins (
  traveler_id bigint primary key references public.travelers (id) on delete cascade,
  city_id bigint references public.cities (id) on delete set null,
  place_name text not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  status text not null default 'here' check (status in ('here', 'left')),
  note text,
  arriving_at timestamptz,
  expires_at timestamptz,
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

create index if not exists transport_bookings_start_date_idx on public.transport_bookings (start_date);
create index if not exists transport_bookings_city_id_idx on public.transport_bookings (city_id);
create index if not exists transport_bookings_kind_idx on public.transport_bookings (kind);
create index if not exists transport_bookings_created_by_idx on public.transport_bookings (created_by);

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

create or replace function public.normalize_traveler_email()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.email is not null then
    new.email := nullif(lower(trim(new.email)), '');
  end if;
  return new;
end;
$$;

drop trigger if exists travelers_normalize_email on public.travelers;
create trigger travelers_normalize_email
  before insert or update of email on public.travelers
  for each row execute function public.normalize_traveler_email();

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

drop trigger if exists transport_bookings_set_updated_at on public.transport_bookings;
create trigger transport_bookings_set_updated_at
  before update on public.transport_bookings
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
        t.auth_user_id is null
        and t.email is not null
        and exists (
          select 1
          from auth.users u
          where u.id = (select auth.uid())
            and u.email_confirmed_at is not null
            and lower(u.email) = lower(t.email)
        )
      )
    )
  order by (t.auth_user_id = (select auth.uid())) desc nulls last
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

drop function if exists private.current_traveler_role();

revoke execute on function private.current_traveler_id() from public, anon;
revoke execute on function private.is_trip_member() from public, anon;
revoke execute on function private.is_trip_editor() from public, anon;
revoke execute on function private.is_trip_admin() from public, anon;

grant execute on function private.current_traveler_id() to authenticated;
grant execute on function private.is_trip_member() to authenticated;
grant execute on function private.is_trip_editor() to authenticated;
grant execute on function private.is_trip_admin() to authenticated;

-- 5. Least-privilege table grants (no anon access at all)
revoke all on public.travelers, public.cities, public.stays, public.itinerary_items, public.flights, public.docs_and_lists, public.check_ins, public.travel_days, public.transport_bookings from anon;

grant select, insert, update, delete on public.travelers, public.cities, public.stays, public.itinerary_items, public.flights, public.docs_and_lists, public.check_ins, public.travel_days, public.transport_bookings to authenticated;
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
alter table public.transport_bookings enable row level security;

-- 7. RLS Policies

-- travelers: members can see group roster; only admins can manage roster/emails/roles
drop policy if exists "travelers_select_members" on public.travelers;
create policy "travelers_select_members" on public.travelers
  for select to authenticated
  using ((select private.is_trip_member()));

drop policy if exists "travelers_insert_admin" on public.travelers;
create policy "travelers_insert_admin" on public.travelers
  for insert to authenticated
  with check ((select private.is_trip_admin()));

drop policy if exists "travelers_update_admin_or_self" on public.travelers;
drop policy if exists "travelers_update_admin" on public.travelers;
create policy "travelers_update_admin" on public.travelers
  for update to authenticated
  using ((select private.is_trip_admin()))
  with check ((select private.is_trip_admin()));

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
--   - all trip members can view shared docs ('visa', 'ticket', 'note') and any traveler's shopping list
--   - editors/admins manage shared docs; viewers check items off via public.toggle_doc_check() RPC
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
    (kind <> 'shopping' and (select private.is_trip_editor()))
    or (
      kind = 'shopping'
      and (
        created_by = (select private.current_traveler_id())
        or (select private.is_trip_admin())
      )
    )
  )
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

-- transport_bookings: members read, editors write (bus, boat/ferry, car rental, train)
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

-- 8. Guards & Atomic RPCs for checklist toggling & RSVPs (safe for all trip members including viewers)
create or replace function private.guard_docs_checked_by()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.checked_by is distinct from old.checked_by then
    if (select auth.uid()) is null
      or coalesce(current_setting('app.in_toggle_doc_check', true), '') = 'true'
      or private.is_trip_admin()
      or (old.kind = 'shopping' and old.created_by = private.current_traveler_id())
    then
      return new;
    end if;

    raise exception 'Use toggle_doc_check() to update checklist status' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_docs_checked_by() from public, anon;

drop trigger if exists docs_and_lists_guard_checked_by on public.docs_and_lists;
create trigger docs_and_lists_guard_checked_by
  before update on public.docs_and_lists
  for each row execute function private.guard_docs_checked_by();

create or replace function private.guard_itinerary_rsvp_ids()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.rsvp_ids is distinct from old.rsvp_ids then
    if (select auth.uid()) is null
      or coalesce(current_setting('app.in_toggle_itinerary_rsvp', true), '') = 'true'
      or private.is_trip_admin()
    then
      return new;
    end if;

    raise exception 'Use toggle_itinerary_rsvp() to update RSVPs' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function private.guard_itinerary_rsvp_ids() from public, anon;

drop trigger if exists itinerary_items_guard_rsvp_ids on public.itinerary_items;
create trigger itinerary_items_guard_rsvp_ids
  before update on public.itinerary_items
  for each row execute function private.guard_itinerary_rsvp_ids();

create or replace function public.toggle_doc_check(
  p_doc_id bigint,
  p_target_traveler_id bigint default null
)
returns public.docs_and_lists
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_id bigint;
  v_is_admin boolean;
  v_target_id bigint;
  v_doc public.docs_and_lists;
  v_next_checked bigint[];
begin
  v_caller_id := private.current_traveler_id();
  if v_caller_id is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  v_is_admin := private.is_trip_admin();

  select *
  into v_doc
  from public.docs_and_lists
  where id = p_doc_id
  for update;

  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;

  if v_doc.kind = 'shopping' then
    if v_doc.created_by is distinct from v_caller_id and not v_is_admin then
      raise exception 'Only the list owner or an admin can update this shopping item' using errcode = '42501';
    end if;
    v_target_id := coalesce(p_target_traveler_id, v_doc.created_by, v_caller_id);
  else
    v_target_id := coalesce(p_target_traveler_id, v_caller_id);
  end if;

  if v_doc.kind = 'ticket' and v_doc.track_per_person = false then
    if coalesce(array_length(v_doc.responsible_ids, 1), 0) > 0 then
      if not (v_caller_id = any(v_doc.responsible_ids) or v_is_admin) then
        raise exception 'Only assigned responsible travelers or an admin can update this shared task' using errcode = '42501';
      end if;
    else
      if not private.is_trip_editor() then
        raise exception 'Only editors or admins can update group bookings' using errcode = '42501';
      end if;
      if coalesce(array_length(v_doc.traveler_ids, 1), 0) > 0
        and not (v_caller_id = any(v_doc.traveler_ids))
        and not v_is_admin then
        raise exception 'Only included travelers or an admin can update this group booking' using errcode = '42501';
      end if;
    end if;

    if coalesce(array_length(v_doc.checked_by, 1), 0) > 0 then
      v_next_checked := '{}'::bigint[];
    else
      v_next_checked := array[v_caller_id];
    end if;
  else
    if v_target_id <> v_caller_id and not v_is_admin then
      raise exception 'You can only toggle your own status' using errcode = '42501';
    end if;

    if not exists (select 1 from public.travelers t where t.id = v_target_id) then
      raise exception 'Traveler not found' using errcode = 'P0002';
    end if;

    if v_doc.kind <> 'shopping'
      and coalesce(array_length(v_doc.traveler_ids, 1), 0) > 0
      and not (v_target_id = any(v_doc.traveler_ids))
      and not v_is_admin then
      raise exception 'This item does not apply to your traveler account' using errcode = '42501';
    end if;

    if v_target_id = any(coalesce(v_doc.checked_by, '{}'::bigint[])) then
      v_next_checked := array_remove(coalesce(v_doc.checked_by, '{}'::bigint[]), v_target_id);
    else
      v_next_checked := array_append(coalesce(v_doc.checked_by, '{}'::bigint[]), v_target_id);
    end if;
  end if;

  perform set_config('app.in_toggle_doc_check', 'true', true);

  update public.docs_and_lists
  set checked_by = v_next_checked
  where id = p_doc_id
  returning * into v_doc;

  return v_doc;
end;
$$;

revoke all on function public.toggle_doc_check(bigint, bigint) from public, anon;
grant execute on function public.toggle_doc_check(bigint, bigint) to authenticated;

create or replace function public.toggle_itinerary_rsvp(p_item_id bigint)
returns public.itinerary_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_id bigint;
  v_item public.itinerary_items;
  v_next_rsvps bigint[];
begin
  v_caller_id := private.current_traveler_id();
  if v_caller_id is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  select *
  into v_item
  from public.itinerary_items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'Itinerary item not found' using errcode = 'P0002';
  end if;

  if v_caller_id = any(coalesce(v_item.rsvp_ids, '{}'::bigint[])) then
    v_next_rsvps := array_remove(coalesce(v_item.rsvp_ids, '{}'::bigint[]), v_caller_id);
  else
    v_next_rsvps := array_append(coalesce(v_item.rsvp_ids, '{}'::bigint[]), v_caller_id);
  end if;

  perform set_config('app.in_toggle_itinerary_rsvp', 'true', true);

  update public.itinerary_items
  set rsvp_ids = v_next_rsvps
  where id = p_item_id
  returning * into v_item;

  return v_item;
end;
$$;

revoke all on function public.toggle_itinerary_rsvp(bigint) from public, anon;
grant execute on function public.toggle_itinerary_rsvp(bigint) to authenticated;

create or replace function public.vote_itinerary_location(
  p_item_id bigint,
  p_location_index integer,
  p_vote text
)
returns public.itinerary_items
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller_id bigint;
  v_item public.itinerary_items;
  v_locations jsonb;
  v_entry jsonb;
  v_up_ids bigint[];
  v_down_ids bigint[];
begin
  v_caller_id := private.current_traveler_id();
  if v_caller_id is null then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  if p_vote not in ('up', 'down') then
    raise exception 'Invalid vote value' using errcode = '22023';
  end if;

  if p_location_index is null or p_location_index < 0 then
    raise exception 'Invalid location index' using errcode = '22023';
  end if;

  select *
  into v_item
  from public.itinerary_items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'Itinerary item not found' using errcode = 'P0002';
  end if;

  v_locations := coalesce(v_item.locations, '[]'::jsonb);
  if jsonb_typeof(v_locations) <> 'array' then
    v_locations := '[]'::jsonb;
  end if;

  if jsonb_array_length(v_locations) = 0
    and (
      nullif(btrim(coalesce(v_item.location_name, '')), '') is not null
      or (v_item.lat is not null and v_item.lng is not null)
    )
  then
    v_locations := jsonb_build_array(
      jsonb_build_object(
        'name', coalesce(nullif(btrim(coalesce(v_item.location_name, '')), ''), 'Pinned Location'),
        'lat', v_item.lat,
        'lng', v_item.lng
      )
    );
  end if;

  if p_location_index >= jsonb_array_length(v_locations) then
    raise exception 'Location index out of range' using errcode = '22023';
  end if;

  v_entry := v_locations -> p_location_index;
  if jsonb_typeof(v_entry) <> 'object' then
    raise exception 'Invalid location entry' using errcode = '22023';
  end if;

  select coalesce(array_agg(t.elem::bigint order by t.ord), '{}'::bigint[])
  into v_up_ids
  from jsonb_array_elements_text(
    case
      when jsonb_typeof(v_entry -> 'up_ids') = 'array' then v_entry -> 'up_ids'
      else '[]'::jsonb
    end
  ) with ordinality as t(elem, ord)
  where t.elem ~ '^[0-9]+$';

  select coalesce(array_agg(t.elem::bigint order by t.ord), '{}'::bigint[])
  into v_down_ids
  from jsonb_array_elements_text(
    case
      when jsonb_typeof(v_entry -> 'down_ids') = 'array' then v_entry -> 'down_ids'
      else '[]'::jsonb
    end
  ) with ordinality as t(elem, ord)
  where t.elem ~ '^[0-9]+$';

  if p_vote = 'up' then
    if v_caller_id = any(v_up_ids) then
      v_up_ids := array_remove(v_up_ids, v_caller_id);
    else
      v_up_ids := array_append(array_remove(v_up_ids, v_caller_id), v_caller_id);
    end if;
    v_down_ids := array_remove(v_down_ids, v_caller_id);
  else
    if v_caller_id = any(v_down_ids) then
      v_down_ids := array_remove(v_down_ids, v_caller_id);
    else
      v_down_ids := array_append(array_remove(v_down_ids, v_caller_id), v_caller_id);
    end if;
    v_up_ids := array_remove(v_up_ids, v_caller_id);
  end if;

  if coalesce(array_length(v_up_ids, 1), 0) > 0 then
    v_entry := jsonb_set(v_entry, '{up_ids}', to_jsonb(v_up_ids), true);
  else
    v_entry := v_entry - 'up_ids';
  end if;

  if coalesce(array_length(v_down_ids, 1), 0) > 0 then
    v_entry := jsonb_set(v_entry, '{down_ids}', to_jsonb(v_down_ids), true);
  else
    v_entry := v_entry - 'down_ids';
  end if;

  v_locations := jsonb_set(v_locations, array[p_location_index::text], v_entry, false);

  update public.itinerary_items
  set locations = v_locations,
      updated_at = now()
  where id = p_item_id
  returning * into v_item;

  return v_item;
end;
$$;

revoke all on function public.vote_itinerary_location(bigint, integer, text) from public, anon;
grant execute on function public.vote_itinerary_location(bigint, integer, text) to authenticated;

-- 9. Durable Edge Function rate limiting (service_role only)
create table if not exists private.edge_rate_limit_events (
  id bigint generated always as identity primary key,
  bucket_key text not null,
  cost integer not null default 1 check (cost > 0),
  created_at timestamptz not null default now()
);

create index if not exists edge_rate_limit_events_bucket_created_idx
  on private.edge_rate_limit_events (bucket_key, created_at desc);

alter table private.edge_rate_limit_events enable row level security;
revoke all on table private.edge_rate_limit_events from public, anon, authenticated;

create or replace function public.check_edge_rate_limit(
  p_bucket_key text,
  p_window_seconds integer,
  p_max_cost integer,
  p_cost integer default 1
)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_window interval;
  v_cutoff timestamptz;
  v_used integer;
  v_oldest timestamptz;
  v_cost integer := greatest(1, coalesce(p_cost, 1));
  v_retry integer;
begin
  if p_bucket_key is null or length(trim(p_bucket_key)) = 0 then
    raise exception 'bucket_key is required';
  end if;
  if p_window_seconds is null or p_window_seconds <= 0 or p_max_cost is null or p_max_cost <= 0 then
    raise exception 'window_seconds and max_cost must be positive';
  end if;

  v_window := make_interval(secs => p_window_seconds);
  v_cutoff := v_now - v_window;

  perform pg_advisory_xact_lock(hashtext(p_bucket_key));

  delete from private.edge_rate_limit_events
  where (bucket_key = p_bucket_key and created_at <= v_cutoff)
     or created_at < (v_now - interval '1 hour');

  select coalesce(sum(cost), 0), min(created_at)
  into v_used, v_oldest
  from private.edge_rate_limit_events
  where bucket_key = p_bucket_key
    and created_at > v_cutoff;

  if v_used + v_cost > p_max_cost then
    v_retry := greatest(
      1,
      ceil(extract(epoch from (coalesce(v_oldest, v_now) + v_window - v_now)))::integer
    );
    return query select false, v_retry;
    return;
  end if;

  insert into private.edge_rate_limit_events (bucket_key, cost, created_at)
  values (p_bucket_key, v_cost, v_now);

  return query select true, 0;
end;
$$;

revoke all on function public.check_edge_rate_limit(text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.check_edge_rate_limit(text, integer, integer, integer) to service_role;

-- 10. Supabase Realtime publication for live group updates (RLS still enforced)
do $$
declare
  v_table text;
  v_tables text[] := array[
    'check_ins',
    'itinerary_items',
    'docs_and_lists',
    'stays',
    'flights',
    'transport_bookings',
    'cities',
    'travel_days'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array v_tables loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end
$$;

notify pgrst, 'reload schema';
