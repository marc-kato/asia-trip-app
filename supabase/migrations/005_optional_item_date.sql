-- ============================================================================
-- Migration 005: Allow unscheduled / "Anytime" ideas (nullable item_date)
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.itinerary_items
  alter column item_date drop not null;
