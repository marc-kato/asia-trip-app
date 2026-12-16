-- ============================================================================
-- Migration 014: Add 'train' transport icon to itinerary_items.transit_mode
-- and travel_days.icon CHECK constraints (and ensure transit_mode exists if
-- Migration 010 was not previously run).
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.itinerary_items
  add column if not exists transit_mode text;

alter table public.itinerary_items
  drop constraint if exists itinerary_items_transit_mode_check;

alter table public.itinerary_items
  add constraint itinerary_items_transit_mode_check
  check (transit_mode is null or transit_mode in ('plane', 'car', 'train', 'boat'));

do $$
begin
  if to_regclass('public.travel_days') is not null then
    alter table public.travel_days
      add column if not exists icon text;

    alter table public.travel_days
      drop constraint if exists travel_days_icon_check;

    alter table public.travel_days
      add constraint travel_days_icon_check
      check (icon is null or icon in ('plane', 'car', 'train', 'boat'));
  end if;
end $$;
