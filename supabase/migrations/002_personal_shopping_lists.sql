-- ============================================================================
-- Migration 002: Make "What to Buy" (kind = 'shopping') personal per traveler
-- Run this once in Supabase SQL Editor on your existing travel-app database.
-- ============================================================================

-- 1. Assign the 5 existing seeded Sheet3 shopping items to David
update public.docs_and_lists
set
  created_by = (select id from public.travelers where display_name = 'David' limit 1),
  notes = 'David''s list (from Sheet3)'
where kind = 'shopping'
  and created_by is null;

-- 2. Enforce per-traveler privacy on shopping items via RLS
drop policy if exists "docs_select_members" on public.docs_and_lists;
create policy "docs_select_members" on public.docs_and_lists
  for select to authenticated
  using (
    (kind <> 'shopping' and (select private.is_trip_member()))
    or (kind = 'shopping' and created_by = (select private.current_traveler_id()))
  );

drop policy if exists "docs_insert_editors" on public.docs_and_lists;
create policy "docs_insert_editors" on public.docs_and_lists
  for insert to authenticated
  with check (
    (kind <> 'shopping' and (select private.is_trip_editor()))
    or (kind = 'shopping' and created_by = (select private.current_traveler_id()))
  );

drop policy if exists "docs_update_editors" on public.docs_and_lists;
create policy "docs_update_editors" on public.docs_and_lists
  for update to authenticated
  using (
    (kind <> 'shopping' and (select private.is_trip_member()))
    or (kind = 'shopping' and created_by = (select private.current_traveler_id()))
  )
  with check (
    (kind <> 'shopping' and (select private.is_trip_member()))
    or (kind = 'shopping' and created_by = (select private.current_traveler_id()))
  );

drop policy if exists "docs_delete_editors" on public.docs_and_lists;
create policy "docs_delete_editors" on public.docs_and_lists
  for delete to authenticated
  using (
    (kind <> 'shopping' and (select private.is_trip_editor()))
    or (kind = 'shopping' and created_by = (select private.current_traveler_id()))
  );
