-- Only the service role resolves a capability. Never store a usable URL.
create table if not exists public.event_share_links (
  token_hash text primary key check (length(token_hash) = 64),
  owner_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  external boolean not null default false,
  include_notes boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists event_share_links_owner_event on public.event_share_links(owner_id, event_id);
alter table public.event_share_links enable row level security;
revoke all on public.event_share_links from public, anon, authenticated;
grant select, insert, delete on public.event_share_links to service_role;
