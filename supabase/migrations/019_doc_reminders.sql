-- ============================================================================
-- Migration 019: Add optional remind_date & remind_time on docs_and_lists
-- Supports late-release tickets & time-sensitive visas (e.g., Laos-China
-- Railway tickets opening 3 days before departure at 6:30 AM, or Thailand
-- TDAC opening 3 days before arrival) with in-app reminders and .ics export.
-- Run once in Supabase SQL Editor (idempotent — safe to re-run).
-- ============================================================================

alter table public.docs_and_lists
  add column if not exists remind_date date;

alter table public.docs_and_lists
  add column if not exists remind_time text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'docs_and_lists_remind_time_format_check'
  ) then
    alter table public.docs_and_lists
      add constraint docs_and_lists_remind_time_format_check
      check (remind_time is null or remind_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'docs_and_lists_remind_time_requires_date_check'
  ) then
    alter table public.docs_and_lists
      add constraint docs_and_lists_remind_time_requires_date_check
      check (remind_time is null or remind_date is not null);
  end if;
end
$$;

create index if not exists docs_and_lists_remind_date_idx
  on public.docs_and_lists (remind_date)
  where remind_date is not null;

notify pgrst, 'reload schema';
