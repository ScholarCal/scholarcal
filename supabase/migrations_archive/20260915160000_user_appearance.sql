-- One bounded background per account, shared by web, mobile and Chrome.
create table if not exists public.user_appearance (
  user_id uuid primary key references auth.users(id) on delete cascade,
  background jsonb not null default '{"type":"preset","preset":"default"}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint background_size check (octet_length(background::text) <= 2801000)
);
alter table public.user_appearance enable row level security;

-- Guarded so the migration can be re-run (environments here are not in lockstep).
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_appearance' and policyname = 'Users read own background') then
    create policy "Users read own background" on public.user_appearance for select to authenticated using (auth.uid() = user_id);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_appearance' and policyname = 'Users insert own background') then
    create policy "Users insert own background" on public.user_appearance for insert to authenticated with check (auth.uid() = user_id);
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'user_appearance' and policyname = 'Users update own background') then
    create policy "Users update own background" on public.user_appearance for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
  end if;
end $$;

grant select, insert, update on public.user_appearance to authenticated;
