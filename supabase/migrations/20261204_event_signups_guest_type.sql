-- Venue sign-ups say what they're there as: student, volunteer, or other
-- (with their own words in guest_type_other). Older sign-ups stay null.
--
-- Additive only: two nullable columns, nothing existing changes. Safe to re-run.

alter table public.event_signups
  add column if not exists guest_type text,
  add column if not exists guest_type_other text;

do $$ begin
  alter table public.event_signups
    add constraint event_signups_guest_type_check
    check (guest_type is null or guest_type in ('student', 'volunteer', 'other'));
exception when duplicate_object then null;
end $$;
