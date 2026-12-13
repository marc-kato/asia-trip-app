-- ============================================================================
-- Migration 006: Add Group vs. Side-Trip scoping on cities
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.cities
  add column if not exists scope text not null default 'all' check (scope in ('all', 'individual')),
  add column if not exists traveler_ids bigint[] not null default '{}';
