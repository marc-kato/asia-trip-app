-- ============================================================================
-- Migration 003: Allow viewing any traveler's Visas & What to Buy via dropdown
-- Keeps shopping list writes restricted to the owner or an admin.
-- Run once in Supabase SQL Editor.
-- ============================================================================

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
