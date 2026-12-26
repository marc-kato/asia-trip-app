-- ============================================================================
-- Migration 022: Add 'coffee' to itinerary_items.category CHECK constraint
-- Purely additive & backwards-compatible: existing rows keep their category.
-- Safe rollback: re-categorize any 'coffee' rows to 'food', then restore the
-- previous CHECK constraint without 'coffee'.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.itinerary_items
  drop constraint if exists itinerary_items_category_check;

alter table public.itinerary_items
  add constraint itinerary_items_category_check
  check (category in ('transit', 'food', 'coffee', 'bars', 'sight', 'special', 'activity'));

notify pgrst, 'reload schema';
