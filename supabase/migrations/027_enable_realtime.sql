-- ============================================================================
-- Migration 027: Enable Supabase Realtime for live group trip updates
-- Adds collaborative trip tables to the `supabase_realtime` publication so
-- check-ins, itinerary edits, RSVPs, docs, stays, flights, and transit bookings
-- update live across all travelers' phones (existing RLS policies still apply).
-- Safe to re-run (checks pg_publication_tables before altering).
-- Run once in Supabase SQL Editor.
-- ============================================================================

do $$
declare
  v_table text;
  v_tables text[] := array[
    'check_ins',
    'itinerary_items',
    'docs_and_lists',
    'stays',
    'flights',
    'transport_bookings',
    'cities',
    'travel_days'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_table in array v_tables loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = v_table
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_table);
      end if;
    end loop;
  end if;
end
$$;
