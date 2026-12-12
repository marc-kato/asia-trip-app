-- ============================================================================
-- Migration 004: Add rsvp_ids array on itinerary_items for 1-tap "I'm In" RSVPs
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.itinerary_items
  add column if not exists rsvp_ids bigint[] not null default '{}';
