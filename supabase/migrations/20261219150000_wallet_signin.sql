-- Refuse ambiguous historical mappings instead of choosing an account.
create unique index if not exists wallet_ethereum_identity on public.wallet_accounts
  (lower(wallet_address)) where chain = 'ethereum';
update public.wallet_accounts set wallet_address = lower(wallet_address)
  where chain = 'ethereum' and wallet_address <> lower(wallet_address);

create table if not exists public.wallet_challenges (
  id uuid primary key default gen_random_uuid(),
  browser_secret uuid not null,
  origin text not null,
  owner uuid references auth.users on delete cascade,
  chain text not null check (chain in ('ethereum','solana')),
  proof jsonb,
  receipt uuid unique,
  expires timestamptz not null
);
alter table public.wallet_challenges enable row level security;
revoke all on public.wallet_challenges from public, anon, authenticated;
grant select, insert, update, delete on public.wallet_challenges to service_role;
create index if not exists wallet_challenges_expiry on public.wallet_challenges(expires);

-- Serialize removals so two concurrent requests cannot remove both logins.
create or replace function public.unlink_wallet(p_user uuid,p_wallet uuid)
-- The API role need not have direct SELECT or UPDATE on auth.users.
returns boolean language plpgsql security definer set search_path = '' as $$
declare synthetic boolean;
begin
  select email like '%@wallet.scholarcal.com' into synthetic from auth.users where id=p_user for update;
  if coalesce(synthetic,true) and not exists (
    select 1 from public.wallet_accounts where user_id=p_user and id<>p_wallet
  ) then return false; end if;
  delete from public.wallet_accounts where user_id=p_user and id=p_wallet;
  return found;
end $$;
revoke all on function public.unlink_wallet(uuid,uuid) from public, anon, authenticated;
grant execute on function public.unlink_wallet(uuid,uuid) to service_role;

-- Shared migration slot for the stacked profile change. Unlinking immediately
-- removes the cached picture. The original profile is never overwritten.
create table if not exists public.wallet_avatars (
  user_id uuid primary key references auth.users(id) on delete cascade,
  wallet_id uuid not null references public.wallet_accounts(id) on delete cascade,
  asset_id text not null,
  network text not null,
  image text not null check (length(image) <= 200000 and image like 'data:image/webp;base64,%'),
  checked_at timestamptz not null default now()
);
alter table public.wallet_avatars enable row level security;
revoke all on public.wallet_avatars from public, anon, authenticated;
grant select, insert, update, delete on public.wallet_avatars to service_role;
