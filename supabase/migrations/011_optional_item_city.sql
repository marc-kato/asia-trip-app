-- ============================================================================
-- Migration 011: Allow travel-day / trip-wide itinerary plans (nullable city_id)
-- and let editors (in addition to admins) delete cities they manage.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.itinerary_items
  alter column city_id drop not null;

drop policy if exists "cities_delete_admin" on public.cities;
drop policy if exists "cities_delete_editors" on public.cities;
create policy "cities_delete_editors" on public.cities
  for delete to authenticated
  using ((select private.is_trip_editor()));
