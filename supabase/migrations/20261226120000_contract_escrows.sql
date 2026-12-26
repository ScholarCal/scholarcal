-- TCT-028/030. Private funding reservations and transaction lookup hints.
-- The owner-session route authorizes each operation. Only finalized chain reads
-- establish settlement, independently of the task contract's own state.
create table if not exists public.contract_escrows (
  contract_id uuid primary key,
  version int not null,
  terms_hash text not null check (terms_hash ~ '^[0-9a-f]{64}$'),
  chain_id int not null default 84532 check (chain_id = 84532),
  requester text not null check (requester ~ '^0x[0-9a-f]{40}$' and requester <> ('0x' || repeat('0', 40))),
  assignee text not null check (assignee ~ '^0x[0-9a-f]{40}$' and assignee <> ('0x' || repeat('0', 40))),
  reservation_id uuid not null unique,
  funding_tx text unique check (funding_tx ~ '^0x[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  check (requester <> assignee),
  foreign key (contract_id, version, terms_hash)
    references public.task_contract_versions (contract_id, version, terms_hash)
);

alter table public.contract_escrows enable row level security;
revoke all on public.contract_escrows from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.contract_escrows to service_role;
drop policy if exists escrow_service on public.contract_escrows;
create policy escrow_service on public.contract_escrows for all to service_role
  using (true) with check (true);
