-- ============================================================================
-- Migration 010: Add optional transit_mode icon ('plane' | 'car' | 'boat')
-- on itinerary_items for Transit plans & mini-calendar icons.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.itinerary_items
  add column if not exists transit_mode text
  check (transit_mode is null or transit_mode in ('plane', 'car', 'boat'));
