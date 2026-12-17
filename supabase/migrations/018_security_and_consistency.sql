-- ============================================================================
-- Migration 018: Harden toggle_doc_check RPC for Shared Tasks & Group Bookings
-- Ensures server-side authorization matches DocsView UI rules:
--   - Shared tasks (track_per_person = false, responsible_ids non-empty):
--       only listed responsible travelers or an admin can toggle.
--   - Group bookings (track_per_person = false, responsible_ids empty):
--       only editors/admins who are included in traveler_ids (or any editor/admin
--       when traveler_ids is empty = All Travelers) can toggle.
-- Run once in Supabase SQL Editor (idempotent — safe to re-run).
-- ============================================================================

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

  if v_doc.kind = 'ticket' and v_doc.track_per_person = false then
    if coalesce(array_length(v_doc.responsible_ids, 1), 0) > 0 then
      -- Shared task: only listed responsible travelers or an admin may toggle
      if not (v_caller_id = any(v_doc.responsible_ids) or v_is_admin) then
        raise exception 'Only assigned responsible travelers or an admin can update this shared task' using errcode = '42501';
      end if;
    else
      -- Group booking: only editors/admins included in the booking may toggle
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

notify pgrst, 'reload schema';
