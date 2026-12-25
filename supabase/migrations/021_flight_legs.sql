-- ============================================================================
-- Migration 021: Support structured connecting legs / stops per flight
-- Purely additive & backwards-compatible: keeps route, flight_no, depart_label,
-- and arrive_label synced so older clients and rollbacks keep working seamlessly.
-- Safe rollback: alter table public.flights drop column if exists legs;
-- Run once in Supabase SQL Editor.
-- ============================================================================

do $$
begin
  if to_regclass('public.flights') is not null then
    alter table public.flights
      add column if not exists legs jsonb not null default '[]'::jsonb;

    if not exists (
      select 1
      from pg_constraint
      where conname = 'flights_legs_is_array_check'
        and conrelid = 'public.flights'::regclass
    ) then
      alter table public.flights
        add constraint flights_legs_is_array_check
        check (jsonb_typeof(legs) = 'array');
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';
