-- Inbound enquiries from the public site.
--
-- These are stored rather than only emailed. ScholarCal has no transactional
-- email provider — reminder mail goes out through each user's own Gmail/Outlook
-- OAuth connection, which an anonymous visitor does not have. Notification is
-- therefore best-effort, and a contact form that can silently drop a sales lead
-- because an API call failed is worse than no form at all. The row is the record
-- of truth; the email is a convenience.
--
-- Written by unauthenticated visitors through a service-role API route, so RLS
-- denies all direct client access.
--
-- Additive and idempotent per the repo's migration rules.

create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),

  name text not null,
  email text not null,
  phone text,
  message text not null,

  -- Where it came from, so /contact and the enterprise page can be told apart.
  source text not null default 'contact',

  -- Whether the best-effort notification actually went out.
  notified_at timestamptz,
  notify_error text,

  handled boolean not null default false
);

create index if not exists contact_messages_created_idx
  on public.contact_messages (created_at desc);

create index if not exists contact_messages_unhandled_idx
  on public.contact_messages (created_at desc) where handled = false;

alter table public.contact_messages enable row level security;

-- No policies: RLS with zero policies denies anon and authenticated entirely.
-- The service-role key used by the API route bypasses RLS by design.
