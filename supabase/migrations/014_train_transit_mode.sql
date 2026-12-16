-- ============================================================================
-- Migration 014: Add 'train' transport icon to itinerary_items.transit_mode
-- and travel_days.icon CHECK constraints.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.itinerary_items
  drop constraint if exists itinerary_items_transit_mode_check;

alter table public.itinerary_items
  add constraint itinerary_items_transit_mode_check
  check (transit_mode is null or transit_mode in ('plane', 'car', 'train', 'boat'));

alter table public.travel_days
  drop constraint if exists travel_days_icon_check;

alter table public.travel_days
  add constraint travel_days_icon_check
  check (icon is null or icon in ('plane', 'car', 'train', 'boat'));
