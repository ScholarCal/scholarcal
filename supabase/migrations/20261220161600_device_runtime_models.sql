-- DEV-045: optional discovery data accompanying the legacy runtime array.
alter table public.agent_devices
  add column if not exists runtime_models jsonb not null default '[]'::jsonb;
