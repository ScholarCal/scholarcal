begin;
\ir ../migrations/20261121220000_agent_devices.sql
\ir ../migrations/20261220151000_task_contracts.sql
\ir ../migrations/20261220152500_contract_iphone_keys.sql
do $$
declare owner_id uuid:=gen_random_uuid(); kid uuid:=gen_random_uuid();
begin
  assert not has_function_privilege('authenticated','public.contract_register_iphone(uuid,uuid,text)','execute');
  assert public.contract_register_iphone(owner_id,kid,repeat('a',43));
  assert public.contract_register_iphone(owner_id,kid,repeat('a',43));
  assert not public.contract_register_iphone(owner_id,kid,repeat('b',43));
  assert public.contract_signing_key(owner_id,kid)->>'platform'='iphone';
  update public.owner_signing_keys set revoked_at=now() where user_id=owner_id and key_id=kid;
  assert not public.contract_register_iphone(owner_id,kid,repeat('a',43));
  assert public.contract_signing_key(owner_id,kid) is null;
end $$;
rollback;
