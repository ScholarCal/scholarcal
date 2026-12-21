-- Login-free booking links. Public routes use the service role; direct client
-- access remains denied by RLS so neither the host's calendar nor visitor data
-- can be read from Supabase.

create table if not exists public.booking_links (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  slug text not null unique,
  destination_kind text not null default 'personal' check (destination_kind in ('personal', 'shared', 'external')),
  shared_calendar_id uuid references public.shared_calendars(id) on delete set null,
  external_calendar_id uuid references public.external_calendars(id) on delete set null,
  duration_minutes integer not null default 30 check (duration_minutes between 15 and 240),
  -- Optional owner preference. Null means use ScholarCal's automatic free-time defaults.
  availability_rules jsonb,
  reminder_schedule jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint booking_links_slug_format check (slug ~ '^[a-z0-9][a-z0-9-]{5,79}$'),
  constraint booking_links_destination check (
    (destination_kind = 'personal' and shared_calendar_id is null and external_calendar_id is null)
    or (destination_kind = 'shared' and shared_calendar_id is not null and external_calendar_id is null)
    or (destination_kind = 'external' and external_calendar_id is not null and shared_calendar_id is null)
  )
);

create index if not exists booking_links_owner_created_idx on public.booking_links(owner_user_id, created_at desc);

create table if not exists public.booking_link_reservations (
  id uuid primary key default gen_random_uuid(),
  booking_link_id uuid not null references public.booking_links(id) on delete cascade,
  slot_start timestamptz not null,
  slot_end timestamptz not null,
  visitor_name text not null,
  visitor_email text not null,
  timezone text not null,
  event_id uuid references public.user_events(id) on delete set null,
  status text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at timestamptz not null default now(),
  constraint booking_link_reservations_order check (slot_end > slot_start),
  unique (booking_link_id, slot_start)
);

create index if not exists booking_link_reservations_future_idx on public.booking_link_reservations(booking_link_id, slot_start)
  where status = 'confirmed';

alter table public.booking_links enable row level security;
alter table public.booking_link_reservations enable row level security;

do $$ begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'booking_links' and policyname = 'owners manage booking links'
  ) then
    create policy "owners manage booking links" on public.booking_links
      for all to authenticated using (owner_user_id = auth.uid()) with check (owner_user_id = auth.uid());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'booking_link_reservations' and policyname = 'owners read booking reservations'
  ) then
    -- Visitors use the public server route; hosts can see their reservation rows.
    create policy "owners read booking reservations" on public.booking_link_reservations
      for select to authenticated using (
        exists (select 1 from public.booking_links l where l.id = booking_link_id and l.owner_user_id = auth.uid())
      );
  end if;
end $$;
