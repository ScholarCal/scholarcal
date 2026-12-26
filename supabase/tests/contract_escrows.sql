-- Disposable CI baseline only. No wallet, RPC or external accounts.
begin;
\ir ../migrations/20261121220000_agent_devices.sql
\ir ../migrations/20261220151000_task_contracts.sql
\ir ../migrations/20261226120000_contract_escrows.sql
\ir ../migrations/20261226120000_contract_escrows.sql

do $$
declare
  permission text;
  cid uuid;
  sender uuid := gen_random_uuid();
begin
  assert (select relrowsecurity from pg_class where oid = 'public.contract_escrows'::regclass);
  foreach permission in array array['select','insert','update','delete'] loop
    assert not has_table_privilege('anon','public.contract_escrows',permission);
    assert not has_table_privilege('authenticated','public.contract_escrows',permission);
    assert has_table_privilege('service_role','public.contract_escrows',permission);
  end loop;
  assert not has_table_privilege('service_role','public.contract_escrows','truncate');

  foreach cid in array array['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222']::uuid[] loop
    insert into public.task_contracts(id,sender_user_id,recipient_user_id,connection_id,
      contract_request_id,state,accepted_version,expires_at)
      values(cid,sender,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),'accepted',1,now());
    insert into public.task_contract_versions(contract_id,version,author_user_id,sender_did,recipient_did,terms,terms_hash)
      values(cid,1,sender,'did:test:a','did:test:b',
        '{"task":"Review","deliverable":"Notes","return_method":"report_text","expiry":null,
          "deadline":null,"reply":null,"reward_credits":null,"limits":{"no_spending":true,
          "no_sending_mail":true,"no_deleting":true,"ask_before_out_of_scope":true}}',repeat('a',64));
  end loop;
end $$;

set local role service_role;
do $$
declare
  cid uuid := '11111111-1111-4111-8111-111111111111';
  other uuid := '22222222-2222-4222-8222-222222222222';
  first_id uuid := gen_random_uuid();
  retry_id uuid := gen_random_uuid();
  payer text := '0x' || repeat('a',40);
  worker text := '0x' || repeat('b',40);
  tx text := '0x' || repeat('c',64);
  digest text := repeat('a',64);
begin
  begin
    insert into public.contract_escrows(contract_id,version,terms_hash,requester,assignee,reservation_id)
      values(cid,1,repeat('b',64),payer,worker,first_id);
    raise exception 'accepted a different terms hash';
  exception when foreign_key_violation then null; end;

  insert into public.contract_escrows(contract_id,version,terms_hash,requester,assignee,reservation_id)
    values(cid,1,digest,payer,worker,first_id);
  assert (select chain_id = 84532 and funding_tx is null from public.contract_escrows where contract_id = cid);
  begin
    update public.contract_escrows set chain_id = 8453 where contract_id = cid;
    raise exception 'accepted the wrong chain';
  exception when check_violation then null; end;
  begin
    update public.contract_escrows set assignee = payer where contract_id = cid;
    raise exception 'accepted self-assignment';
  exception when check_violation then null; end;
  begin
    update public.contract_escrows set requester = '0x' || repeat('0',40) where contract_id = cid;
    raise exception 'accepted the zero address';
  exception when check_violation then null; end;
  begin
    update public.contract_escrows set funding_tx = '0x' || repeat('A',64) where contract_id = cid;
    raise exception 'accepted a noncanonical transaction hash';
  exception when check_violation then null; end;
  begin
    insert into public.contract_escrows(contract_id,version,terms_hash,requester,assignee,reservation_id)
      values(cid,1,digest,payer,worker,retry_id);
    raise exception 'reserved a contract twice';
  exception when unique_violation then null; end;
  begin
    insert into public.contract_escrows(contract_id,version,terms_hash,requester,assignee,reservation_id)
      values(other,1,digest,payer,worker,first_id);
    raise exception 'reused a reservation';
  exception when unique_violation then null; end;

  -- Interleave stale tab callbacks with submission and a finalized revert.
  update public.contract_escrows set funding_tx = tx
    where contract_id = cid and reservation_id = first_id and funding_tx is null;
  assert found;
  delete from public.contract_escrows
    where contract_id = cid and reservation_id = first_id and funding_tx is null;
  assert not found;
  begin
    insert into public.contract_escrows(contract_id,version,terms_hash,requester,assignee,reservation_id,funding_tx)
      values(other,1,digest,payer,worker,retry_id,tx);
    raise exception 'bound the transaction to a second contract';
  exception when unique_violation then null; end;
  update public.contract_escrows set reservation_id = retry_id, funding_tx = null
    where contract_id = cid and funding_tx = tx;
  assert found;
  update public.contract_escrows set reservation_id = gen_random_uuid(), funding_tx = null
    where contract_id = cid and funding_tx = tx;
  assert not found;
  update public.contract_escrows set funding_tx = tx
    where contract_id = cid and reservation_id = first_id and funding_tx is null;
  assert not found;
  delete from public.contract_escrows
    where contract_id = cid and reservation_id = retry_id and funding_tx is null;
  assert found;
end $$;
rollback;
