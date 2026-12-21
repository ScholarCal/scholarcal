-- Enterprise "book a call" requests from the public marketing site (/enterprise).
--
-- Separate from individual pricing: these are business/partnership conversations
-- where ScholarCal may be forked and tuned for the customer. Rows are written by
-- unauthenticated visitors through a service-role API route, so RLS denies all
-- direct client access and the route is the only writer.
--
-- Additive and idempotent per the repo's migration rules.

create table if not exists public.enterprise_bookings (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),

  -- Requested slot (resolved against the host's real availability at request time).
  slot_start timestamptz not null,
  slot_end timestamptz not null,
  timezone text not null,

  -- Who is asking.
  contact_name text not null,
  contact_email text not null,
  company text not null,
  team_size text,
  use_case text,

  status text not null default 'requested',
  -- The event created on the host calendar once the call is accepted, if any.
  event_id uuid,

  constraint enterprise_bookings_slot_order check (slot_end > slot_start),
  constraint enterprise_bookings_status_check
    check (status in ('requested', 'confirmed', 'declined', 'cancelled'))
);

create index if not exists enterprise_bookings_slot_start_idx
  on public.enterprise_bookings (slot_start);

create index if not exists enterprise_bookings_status_created_idx
  on public.enterprise_bookings (status, created_at desc);

-- One outstanding request per email per slot; makes the booking POST safely
-- retryable without creating duplicates.
create unique index if not exists enterprise_bookings_email_slot_key
  on public.enterprise_bookings (lower(contact_email), slot_start);

alter table public.enterprise_bookings enable row level security;

-- No policies: RLS with zero policies denies anon and authenticated entirely.
-- The service-role key used by the API route bypasses RLS by design.
