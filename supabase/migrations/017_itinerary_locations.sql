-- ============================================================================
-- Migration 017: Support multiple locations/addresses per itinerary item
-- Purely additive & backwards-compatible: keeps location_name/lat/lng synced
-- to the first location so older builds keep working seamlessly.
-- Safe rollback: alter table public.itinerary_items drop column if exists locations;
-- Run once in Supabase SQL Editor.
-- ============================================================================

do $$
begin
  if to_regclass('public.itinerary_items') is not null then
    alter table public.itinerary_items
      add column if not exists locations jsonb not null default '[]'::jsonb;

    if not exists (
      select 1
      from pg_constraint
      where conname = 'itinerary_items_locations_is_array_check'
        and conrelid = 'public.itinerary_items'::regclass
    ) then
      alter table public.itinerary_items
        add constraint itinerary_items_locations_is_array_check
        check (jsonb_typeof(locations) = 'array');
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';
