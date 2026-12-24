-- Disposable CI baseline only. All schema and data changes roll back.
\set ON_ERROR_STOP on
begin;
\ir ../migrations/20261121220000_agent_devices.sql
\ir ../migrations/20261122010000_agent_approvals.sql
\ir ../migrations/20261220151000_task_contracts.sql
\ir ../migrations/20261224020000_peer_agent_messages.sql
\ir ../migrations/20261224020000_peer_agent_messages.sql

create function pg_temp.expect_refusal(actor uuid, cmd jsonb, reason text default 'NOT_AVAILABLE')
returns void language plpgsql as $$
begin
  begin
    perform public.peer_messages(actor,cmd);
  exception when raise_exception then
    if sqlerrm = reason then return; end if;
    raise;
  end;
  raise exception 'Expected % from %', reason, cmd->>'op';
end $$;

do $$
declare
  a uuid := '11111111-1111-4111-8111-111111111111';
  b uuid := '22222222-2222-4222-8222-222222222222';
  outsider uuid := gen_random_uuid();
  conn uuid := gen_random_uuid();
  pair_b uuid := gen_random_uuid();
  machine uuid := gen_random_uuid();
  identity_b uuid := gen_random_uuid();
  pref jsonb := jsonb_build_object('op','settings','pair_id',pair_b,'enabled',true,
    'device_id',machine,'runtime','ollama:llama3','blocked',false,'muted',false);
  send_cmd jsonb := jsonb_build_object('op','send','recipient_id',b,
    'message_id',gen_random_uuid(),'body','Private question');
  collect_cmd jsonb := jsonb_build_object('op','collect','device_id',machine);
  read_cmd jsonb; answer_cmd jsonb; result jsonb; mid uuid; tbl text; role_name text;
begin
  foreach tbl in array array['peer_message_settings','peer_agent_messages','peer_message_audit'] loop
    assert (select relrowsecurity from pg_class where oid=('public.'||tbl)::regclass);
    foreach role_name in array array['anon','authenticated','service_role'] loop
      assert not has_table_privilege(role_name,'public.'||tbl,'INSERT, UPDATE, DELETE, TRUNCATE');
      if role_name <> 'service_role' then
        assert not has_table_privilege(role_name,'public.'||tbl,'SELECT');
      end if;
    end loop;
  end loop;
  assert not has_function_privilege('anon','public.peer_messages(uuid,jsonb)','EXECUTE');
  assert not has_function_privilege('authenticated','public.peer_messages(uuid,jsonb)','EXECUTE');
  assert has_function_privilege('service_role','public.peer_messages(uuid,jsonb)','EXECUTE');

  insert into auth.users(id,email) values
    (a,'a@example.invalid'),(b,'b@example.invalid'),(outsider,'c@example.invalid') on conflict do nothing;
  insert into public.user_settings(user_id,notify_push) values(a,true),(b,true)
    on conflict(user_id) do update set notify_push=excluded.notify_push;
  insert into public.contact_connections(id,user_a_id,user_b_id) values(conn,a,b);
  insert into public.claw_agent_identities(id,user_id,did,owner_did,name,public_key,kind) values
    (gen_random_uuid(),a,'did:test:a','did:user:a','A','key-a','platform'),
    (gen_random_uuid(),b,'did:test:b','did:user:b','B','key-b','platform'),
    (identity_b,b,'did:test:pc','did:user:b','PC',repeat('d',43),'device');
  insert into public.agent_devices(id,user_id,identity_id,did,public_key,name,platform,approved_at,runtimes)
    values(machine,b,identity_b,'did:test:pc',repeat('d',43),'PC','linux',now(),'["ollama:llama3"]');

  -- An active contact, a one-way pair and a reciprocal pair alone each fall short.
  perform pg_temp.expect_refusal(a,send_cmd);
  insert into public.claw_agent_pairs(id,user_id,local_did,peer_did,contact_connection_id)
    values(pair_b,b,'did:test:b','did:test:a',conn);
  perform pg_temp.expect_refusal(a,send_cmd);
  insert into public.claw_agent_pairs(id,user_id,local_did,peer_did,contact_connection_id)
    values(gen_random_uuid(),a,'did:test:a','did:test:b',conn);
  perform pg_temp.expect_refusal(a,send_cmd);
  perform pg_temp.expect_refusal(a,pref);
  perform pg_temp.expect_refusal(b,pref||jsonb_build_object('device_id',gen_random_uuid()));
  perform public.peer_messages(b,pref);
  assert (select 'messages'=any(scopes) from public.claw_agent_pairs where id=pair_b);
  perform pg_temp.expect_refusal(a,send_cmd||'{"agent":true}','APPROVAL_REQUIRED');
  perform pg_temp.expect_refusal(outsider,send_cmd);

  result := public.peer_messages(a,send_cmd);
  mid := (result#>>'{message,id}')::uuid;
  assert result @> '{"created":true,"message":{"status":"queued"}}';
  assert public.peer_messages(a,send_cmd) @> jsonb_build_object('created',false,'message',jsonb_build_object('id',mid));
  perform pg_temp.expect_refusal(a,send_cmd||'{"body":"Changed"}','CONFLICT');
  assert (select count(*)=1 from public.notification_queue where entity_id=mid and user_id=b and channel='push');
  assert not exists(select from public.notification_queue where entity_id=mid
    and (channel='email' or body like '%Private question%'));

  read_cmd := jsonb_build_object('op','thread','thread_id',result#>>'{message,thread_id}');
  perform pg_temp.expect_refusal(outsider,read_cmd);
  assert public.peer_messages(b,collect_cmd) @> jsonb_build_object('inbox',jsonb_build_array(jsonb_build_object('id',mid)));
  assert jsonb_array_length(public.peer_messages(b,collect_cmd)->'inbox')=1;
  answer_cmd := jsonb_build_object('op','answer','device_id',machine,'id',mid,'reply','Private reply','failed',false);
  perform pg_temp.expect_refusal(a,answer_cmd);
  perform pg_temp.expect_refusal(b,answer_cmd||jsonb_build_object('device_id',gen_random_uuid()));
  assert public.peer_messages(b,answer_cmd) @> '{"message":{"status":"answered"}}';
  assert public.peer_messages(a,read_cmd) @> '{"messages":[{"reply":"Private reply"}]}';
  assert public.peer_messages(b,read_cmd) @> '{"messages":[{"reply":"Private reply"}]}';
  assert exists(select from public.peer_message_audit);
  assert not exists(select from public.peer_message_audit e where to_jsonb(e)::text like '%Private%');

  -- Mute retains delivery. Block denies subsequent sends and stops pending delivery.
  perform public.peer_messages(b,pref||'{"muted":true}');
  send_cmd := send_cmd||jsonb_build_object('message_id',gen_random_uuid(),'thread_id',read_cmd->>'thread_id');
  result := public.peer_messages(a,send_cmd);
  mid := (result#>>'{message,id}')::uuid;
  assert jsonb_array_length(public.peer_messages(a,read_cmd)->'messages')=2;
  assert not exists(select from public.notification_queue where entity_id=mid and channel='push');
  assert jsonb_array_length(public.peer_messages(b,collect_cmd)->'inbox')=1;
  perform public.peer_messages(b,pref||'{"enabled":false,"blocked":true}');
  send_cmd := send_cmd-'thread_id'||jsonb_build_object('message_id',gen_random_uuid());
  perform pg_temp.expect_refusal(a,send_cmd);
  assert jsonb_array_length(public.peer_messages(b,collect_cmd)->'inbox')=0;
  perform pg_temp.expect_refusal(b,answer_cmd||jsonb_build_object('id',mid));

  perform public.peer_messages(b,pref);
  for i in 3..10 loop
    perform public.peer_messages(a,send_cmd||jsonb_build_object('message_id',gen_random_uuid()));
  end loop;
  perform pg_temp.expect_refusal(a,send_cmd,'RATE_LIMIT');
  update public.contact_connections set status='revoked' where id=conn;
  assert jsonb_array_length(public.peer_messages(b,collect_cmd)->'inbox')=0;
  perform pg_temp.expect_refusal(a,send_cmd);
end $$;
rollback;
