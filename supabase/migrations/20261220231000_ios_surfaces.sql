alter table public.notification_subscriptions add column installation_id uuid;
alter table public.live_activity_tokens add column installation_id uuid;

alter table public.live_activity_sessions add column start_notice text;

-- Pre-cutover pending starts were scheduled AFTER sending the normal push.
-- Retain the sessions and update tokens for silent updates and ends.
update public.live_activity_sessions set start_pending_tokens = '{}'
where cardinality(start_pending_tokens) > 0;

-- Only dispatchers can reserve a visible surface. Never store raw push tokens here.
create table public.ios_surface_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  phone text not null,
  event_key text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, phone, event_key)
);
alter table public.ios_surface_claims enable row level security;
revoke all on public.ios_surface_claims from public, anon, authenticated;
grant select, insert, delete on public.ios_surface_claims to service_role;
