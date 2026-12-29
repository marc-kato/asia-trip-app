-- ============================================================================
-- Migration 024: Remove 'tentative' status from itinerary_items (use 'idea')
-- Converts existing 'tentative' rows to 'idea', updates default to 'idea',
-- and restricts the CHECK constraint to ('confirmed', 'idea').
-- Run once in Supabase SQL Editor.
-- ============================================================================

update public.itinerary_items
set status = 'idea',
    updated_at = now()
where status = 'tentative';

alter table public.itinerary_items
  alter column status set default 'idea';

alter table public.itinerary_items
  drop constraint if exists itinerary_items_status_check;

alter table public.itinerary_items
  add constraint itinerary_items_status_check
  check (status in ('confirmed', 'idea'));

notify pgrst, 'reload schema';
