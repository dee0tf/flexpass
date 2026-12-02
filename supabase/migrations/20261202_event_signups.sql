-- People who sign up at an event venue via the QR poster (/join/<event_id>).
-- Visible to FlexPass admin and to that event's host (through the
-- /api/event-signup route, which checks ownership). Each signup is also
-- added to newsletter_subscribers by the API.
--
-- Additive only: creates a new table + index, touches nothing existing.
-- RLS on with zero policies — only the service role (API routes) can use it.
-- Safe to re-run.

create table if not exists public.event_signups (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  email text not null,
  phone text,
  created_at timestamptz not null default now(),
  -- Signing up twice at the same event updates the row instead of duplicating it.
  unique (event_id, email)
);

create index if not exists event_signups_event_created_idx
  on public.event_signups (event_id, created_at desc);

alter table public.event_signups enable row level security;
