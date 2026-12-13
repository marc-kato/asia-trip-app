-- ============================================================================
-- Migration 009: Add traveler_ids array on docs_and_lists
-- Empty array '{}' = All Travelers; non-empty = only listed travelers need it.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.docs_and_lists
  add column if not exists traveler_ids bigint[] not null default '{}';
