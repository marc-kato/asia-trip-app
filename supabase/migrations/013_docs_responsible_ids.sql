-- ============================================================================
-- Migration 013: Add responsible_ids array on docs_and_lists
-- Allows 1 or more travelers to share responsibility for booking a single
-- shared item (car rental, charter boat, group transfer) used by everyone
-- listed in traveler_ids.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.docs_and_lists
  add column if not exists responsible_ids bigint[] not null default '{}';
