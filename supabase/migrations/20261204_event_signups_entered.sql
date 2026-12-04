-- Door staff can mark a venue sign-up as entered from the check-in screen
-- (/api/checkin/signups). Null = not in yet.
--
-- Additive only: one nullable column, nothing existing changes. Safe to re-run.

alter table public.event_signups
  add column if not exists entered_at timestamptz;
