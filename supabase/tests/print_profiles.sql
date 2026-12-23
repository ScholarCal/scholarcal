-- TCT-025. Run after the baseline on a disposable database. Everything rolls back.
begin;
\ir ../migrations/20261121220000_agent_devices.sql
\ir ../migrations/20261220151000_task_contracts.sql
\ir ../migrations/20261221215000_print_profiles.sql
\ir ../migrations/20261221215000_print_profiles.sql
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); lo uuid; hi uuid; conn uuid; r jsonb;
begin
  insert into auth.users(id,email) values(a,'a@example.invalid'),(b,'b@example.invalid');
  lo:=least(a,b); hi:=greatest(a,b);
  insert into public.contact_connections(user_a_id,user_b_id,status) values(lo,hi,'active') returning id into conn;
  insert into public.claw_agent_pairs(user_id,local_did,peer_did,contact_connection_id,status)
    values(a,'did:a','did:b',conn,'active'),(b,'did:b','did:a',conn,'active');
  perform public.contract_print_profile_save(b,array['PLA'],3);
  perform public.contract_print_profile_save(b,array['PLA','PETG'],4);
  r:=public.contract_print_profiles(b);
  assert r->'own'='{"materials":["PLA","PETG"],"color_days":4}'::jsonb, 'owner reads the latest save';
  assert public.contract_print_profiles(a)->'contacts'='[]'::jsonb, 'hidden without permission';
  update public.claw_agent_pairs set scopes='{delegate_tasks}' where user_id=a;
  assert public.contract_print_profiles(a)->'contacts'='[]'::jsonb, 'the viewer cannot grant it to themself';
  update public.claw_agent_pairs set scopes='{delegate_tasks}' where user_id=b;
  r:=public.contract_print_profiles(a);
  assert jsonb_array_length(r->'contacts')=1 and r->'contacts'->0->>'user_id'=b::text and r->'own'='null'::jsonb, 'visible once allowed';
  update public.contact_connections set status='revoked' where id=conn;
  assert public.contract_print_profiles(a)->'contacts'='[]'::jsonb, 'hidden after disconnecting';
  assert not has_table_privilege('authenticated','public.print_profiles','select')
    and not has_function_privilege('authenticated','public.contract_print_profiles(uuid)','execute')
    and not has_function_privilege('anon','public.contract_print_profile_save(uuid,text[],int)','execute')
    and has_function_privilege('service_role','public.contract_print_profiles(uuid)','execute'), 'service only';
end $$;
rollback;
