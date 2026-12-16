-- ============================================================================
-- Migration 016: Security Hardening, Atomic Check/RSVP RPCs & Data Integrity
-- Run in Supabase SQL Editor (idempotent — safe to re-run).
-- ============================================================================

-- 1. Normalize traveler emails to lowercase/trimmed so exact lookups never need ILIKE
update public.travelers
set email = lower(trim(email))
where email is not null
  and email <> lower(trim(email));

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

-- 2. Enforce case-insensitive unique email index & drop redundant auth_user_id index
drop index if exists public.travelers_auth_user_id_idx;
drop index if exists public.travelers_lower_email_idx;
create unique index if not exists travelers_lower_email_uidx
  on public.travelers (lower(email))
  where email is not null;

-- 3. Harden private.current_traveler_id():
--    - Prefer explicit auth_user_id match deterministically (ORDER BY)
--    - Only fall back to email match when auth_user_id IS NULL AND email is confirmed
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
        and lower(t.email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
        and exists (
          select 1
          from auth.users u
          where u.id = (select auth.uid())
            and u.email_confirmed_at is not null
        )
      )
    )
  order by (t.auth_user_id = (select auth.uid())) desc
  limit 1;
$$;

revoke execute on function private.current_traveler_id() from public, anon;
grant execute on function private.current_traveler_id() to authenticated;

-- 4. Tighten public.travelers UPDATE RLS: only admins can modify roster/emails/roles
drop policy if exists "travelers_update_admin_or_self" on public.travelers;
drop policy if exists "travelers_update_admin" on public.travelers;
create policy "travelers_update_admin" on public.travelers
  for update to authenticated
  using ((select private.is_trip_admin()))
  with check ((select private.is_trip_admin()));

-- 5. Tighten docs_and_lists UPDATE RLS:
--    - Non-shopping docs ('visa', 'ticket', 'note') require editor/admin role
--    - Shopping items can only be updated by their owner or an admin
--    - Viewers can still toggle their own checkmarks via public.toggle_doc_check() RPC below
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

-- 6. Atomic RPC for toggling doc/visa/ticket/shopping checkmarks without exposing full-row UPDATE to viewers
--    Also prevents concurrent check overwrites across devices.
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
  v_target_id := coalesce(p_target_traveler_id, v_caller_id);

  select *
  into v_doc
  from public.docs_and_lists
  where id = p_doc_id
  for update;

  if not found then
    raise exception 'Document not found' using errcode = 'P0002';
  end if;

  -- Shopping items can only be checked by their owner or an admin
  if v_doc.kind = 'shopping' and v_doc.created_by is distinct from v_caller_id and not v_is_admin then
    raise exception 'Only the list owner or an admin can update this shopping item' using errcode = '42501';
  end if;

  -- Non-admins can only toggle their own check (except single group-level tickets)
  if v_target_id <> v_caller_id and not v_is_admin and not (v_doc.kind = 'ticket' and v_doc.track_per_person = false) then
    raise exception 'You can only toggle your own status' using errcode = '42501';
  end if;

  if v_doc.kind = 'ticket' and v_doc.track_per_person = false then
    if coalesce(array_length(v_doc.checked_by, 1), 0) > 0 then
      v_next_checked := '{}'::bigint[];
    else
      v_next_checked := array[v_caller_id];
    end if;
  else
    if v_target_id = any(coalesce(v_doc.checked_by, '{}'::bigint[])) then
      v_next_checked := array_remove(coalesce(v_doc.checked_by, '{}'::bigint[]), v_target_id);
    else
      v_next_checked := array_append(coalesce(v_doc.checked_by, '{}'::bigint[]), v_target_id);
    end if;
  end if;

  update public.docs_and_lists
  set checked_by = v_next_checked
  where id = p_doc_id
  returning * into v_doc;

  return v_doc;
end;
$$;

revoke all on function public.toggle_doc_check(bigint, bigint) from public, anon;
grant execute on function public.toggle_doc_check(bigint, bigint) to authenticated;

-- 7. Atomic RPC for toggling itinerary RSVPs (works for viewers too & avoids concurrent overwrite races)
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

  update public.itinerary_items
  set rsvp_ids = v_next_rsvps
  where id = p_item_id
  returning * into v_item;

  return v_item;
end;
$$;

revoke all on function public.toggle_itinerary_rsvp(bigint) from public, anon;
grant execute on function public.toggle_itinerary_rsvp(bigint) to authenticated;

-- 8. Data integrity CHECK constraints (NOT VALID prevents failing on legacy rows while enforcing all future writes)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cities_date_order_check') then
    alter table public.cities
      add constraint cities_date_order_check check (end_date >= start_date) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cities_coords_check') then
    alter table public.cities
      add constraint cities_coords_check
      check (center_lat between -90 and 90 and center_lng between -180 and 180) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stays_date_order_check') then
    alter table public.stays
      add constraint stays_date_order_check check (check_out >= check_in) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stays_coords_check') then
    alter table public.stays
      add constraint stays_coords_check
      check (
        (lat is null) = (lng is null)
        and (lat is null or (lat between -90 and 90 and lng between -180 and 180))
      ) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'itinerary_items_coords_check') then
    alter table public.itinerary_items
      add constraint itinerary_items_coords_check
      check (
        (lat is null) = (lng is null)
        and (lat is null or (lat between -90 and 90 and lng between -180 and 180))
      ) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'itinerary_items_url_scheme_check') then
    alter table public.itinerary_items
      add constraint itinerary_items_url_scheme_check
      check (url is null or url ~* '^https?://') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'docs_and_lists_url_scheme_check') then
    alter table public.docs_and_lists
      add constraint docs_and_lists_url_scheme_check
      check (url is null or url ~* '^https?://') not valid;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'check_ins_coords_check') then
    alter table public.check_ins
      add constraint check_ins_coords_check
      check (lat between -90 and 90 and lng between -180 and 180) not valid;
  end if;
end $$;

notify pgrst, 'reload schema';
