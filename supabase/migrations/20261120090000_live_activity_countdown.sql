-- NTF-017: automatic iOS Live Activity countdown banner (ActivityKit
-- push-to-start, iOS 17.2+). Additive: older app and edge-function code
-- ignore the new column and tables.
--
-- live_activity_tokens holds the device's push-to-start token (kind
-- 'push_to_start') and per-activity update tokens (kind 'activity', with the
-- event the activity shows). They are kept apart from notification_subscriptions
-- so the normal alert fan-out never sends to a Live Activity token.
-- live_activity_sessions records each banner started, so it is started once
-- per event start (duplicate imports share one) and ended at the start time.

alter table public.user_settings
  add column if not exists live_activity_countdown boolean not null default true;

comment on column public.user_settings.live_activity_countdown is
  'Countdown banner for upcoming events (NTF-017): start an iOS Live Activity when an event reminder fires.';

create table if not exists public.live_activity_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('push_to_start', 'activity')),
  token text not null check (token ~ '^[0-9a-f]{16,512}$'),
  event_id text check (event_id is null or length(event_id) <= 200),
  enabled boolean not null default true,
  -- Activity tokens: the banner state (start + title) this device last confirmed.
  synced_state text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, token)
);

create index if not exists live_activity_tokens_user_kind_idx
  on public.live_activity_tokens (user_id, kind) where enabled;

alter table public.live_activity_tokens enable row level security;

drop policy if exists live_activity_tokens_owner on public.live_activity_tokens;
create policy live_activity_tokens_owner on public.live_activity_tokens
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

create table if not exists public.live_activity_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id text not null,
  title text not null,
  dedupe_key text not null,
  starts_at timestamptz not null,
  started_at timestamptz not null default now(),
  end_sent_at timestamptz,
  reconciled_at timestamptz,
  -- Push-to-start tokens whose start failed transiently; retried until the event starts.
  start_pending_tokens text[] not null default '{}',
  -- The reminder text the start push carries, for those retries.
  start_body text,
  -- The state (start + title) the banner started with; devices with no confirmed state are assumed to show it.
  start_state text,
  -- Lease on the pending-start retry, so overlapping dispatch runs never both send it.
  start_retry_lease_until timestamptz,
  unique (user_id, dedupe_key)
);

-- Re-runnable on a database that already has the table without these columns.
alter table public.live_activity_sessions add column if not exists reconciled_at timestamptz;
alter table public.live_activity_sessions add column if not exists start_pending_tokens text[] not null default '{}';
alter table public.live_activity_sessions add column if not exists start_body text;
alter table public.live_activity_sessions add column if not exists start_state text;
alter table public.live_activity_sessions add column if not exists start_retry_lease_until timestamptz;
alter table public.live_activity_tokens add column if not exists synced_state text;

create index if not exists live_activity_sessions_due_idx
  on public.live_activity_sessions (reconciled_at nulls first) where end_sent_at is null;

-- Written only by the service-role edge function; users may read their own.
alter table public.live_activity_sessions enable row level security;

drop policy if exists live_activity_sessions_owner_read on public.live_activity_sessions;
create policy live_activity_sessions_owner_read on public.live_activity_sessions
  for select to authenticated
  using (user_id = auth.uid());
