-- ============================================================================
-- Migration 015: Add optional time_label and sort_order to public.travel_days
-- Allows custom travel day highlights on All Trip to sort chronologically
-- alongside flights and itinerary plans, and supports manual reordering.
-- Run once in Supabase SQL Editor.
-- ============================================================================

do $$
begin
  if to_regclass('public.travel_days') is not null then
    alter table public.travel_days
      add column if not exists time_label text;

    alter table public.travel_days
      add column if not exists sort_order integer not null default 0;
  end if;
end $$;

notify pgrst, 'reload schema';
