-- ============================================================================
-- Migration 026: Custom Check-In Expiration Time (expires_at)
-- Adds nullable expires_at timestamp to public.check_ins so travelers can
-- choose when their "Here" status fades to "Last seen" (defaulting to 2 hours
-- after arrival when null).
-- Run once in Supabase SQL Editor.
-- ============================================================================

alter table public.check_ins
  add column if not exists expires_at timestamptz;

notify pgrst, 'reload schema';
