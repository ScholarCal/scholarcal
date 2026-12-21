alter table public.user_settings add column if not exists schedule_over_clashes boolean not null default false;
