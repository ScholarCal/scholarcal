-- SEC-018 / IOS-028: the owner's choice about sending data to AI companies.
-- NULL means never asked. Additive and safe to run twice.
alter table public.user_settings add column if not exists ai_data_consent text;
alter table public.user_settings add column if not exists ai_data_consent_version integer;
alter table public.user_settings add column if not exists ai_data_consent_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'user_settings_ai_data_consent_check'
      and conrelid = 'public.user_settings'::regclass
  ) then
    alter table public.user_settings add constraint user_settings_ai_data_consent_check
      check (ai_data_consent in ('granted', 'declined'));
  end if;
end $$;
