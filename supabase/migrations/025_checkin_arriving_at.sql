-- ============================================================================
-- Migration 025: Auto-transitioning Traveler Check-Ins (On the way -> Here -> Last seen)
-- Adds nullable arriving_at timestamp to public.check_ins so an "On the way"
-- check-in automatically transitions to "Here" at arriving_at (even offline),
-- then fades to "Last seen" after 2 hours and auto-hides after 8 hours.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.check_ins
  add column if not exists arriving_at timestamptz;

notify pgrst, 'reload schema';
