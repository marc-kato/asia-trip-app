-- ============================================================================
-- Migration 008: Add 'ticket' kind and track_per_person flag on docs_and_lists
-- Powers the "Tickets & Passes" section under Docs.
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.docs_and_lists
  drop constraint if exists docs_and_lists_kind_check;

alter table public.docs_and_lists
  add constraint docs_and_lists_kind_check
  check (kind in ('visa', 'shopping', 'ticket', 'note'));

alter table public.docs_and_lists
  add column if not exists track_per_person boolean not null default true;
