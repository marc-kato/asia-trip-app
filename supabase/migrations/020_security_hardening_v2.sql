-- ============================================================================
-- Migration 020: Phase 1 Security Hardening & Data Integrity
--   1. Fix private.current_traveler_id() ORDER BY NULLS LAST & authoritative
--      auth.users.email check (prevents unlinked NULL auth_user_id sorting first)
--   2. Guard docs_and_lists.checked_by and itinerary_items.rsvp_ids via BEFORE
--      UPDATE triggers so editors cannot bypass toggle_doc_check / toggle_itinerary_rsvp
--   3. Harden toggle_doc_check() target traveler validation, shopping owner
--      defaulting, and per-person traveler_ids subset enforcement
--   4. Add service_role-only durable sliding-window rate limiter for Edge Functions
--   5. Add flights.seats array CHECK constraint & validate legacy NOT VALID constraints
-- Run once in Supabase SQL Editor (idempotent — safe to re-run).
-- ============================================================================

-- 1. Fix private.current_traveler_id():
--    - Explicit DESC NULLS LAST so an explicitly linked auth_user_id ALWAYS wins
--      over an unlinked (NULL auth_user_id) row
--    - Compare lower(t.email) against authoritative auth.users.email (not stale JWT claim)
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

revoke execute on function private.current_traveler_id() from public, anon;
grant execute on function private.current_traveler_id() to authenticated;

-- Remove unused helper if present
drop function if exists private.current_traveler_role();

-- 2. Guard direct UPDATE bypasses on docs_and_lists.checked_by and itinerary_items.rsvp_ids
create or replace function private.guard_docs_checked_by()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.checked_by is distinct from old.checked_by then
    -- Allow service_role / SQL editor (auth.uid() is null), the toggle_doc_check() RPC,
    -- trip admins, or the owner of a personal shopping item.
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

-- 3. Harden toggle_doc_check() & toggle_itinerary_rsvp()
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

  -- Shopping items can only be checked by their owner or an admin; default admin target to list owner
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

-- 4. Durable Edge Function rate limiting (service_role only)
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

-- 5. Add flights.seats array check & validate NOT VALID constraints from Migration 016
do $$
declare
  rec record;
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'flights_seats_is_array_check'
      and conrelid = 'public.flights'::regclass
  ) then
    alter table public.flights
      add constraint flights_seats_is_array_check
      check (jsonb_typeof(seats) = 'array') not valid;
  end if;

  for rec in
    select
      c.conname,
      c.conrelid::regclass as tbl
    from pg_constraint c
    join pg_namespace n on n.oid = c.connamespace
    where n.nspname = 'public'
      and c.contype = 'c'
      and not c.convalidated
  loop
    begin
      execute format('alter table %s validate constraint %I', rec.tbl, rec.conname);
    exception
      when check_violation then
        raise notice 'Skipping validation for % on % due to existing legacy rows', rec.conname, rec.tbl;
    end;
  end loop;
end $$;

notify pgrst, 'reload schema';
