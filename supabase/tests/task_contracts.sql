-- On the disposable CI baseline only. Signature cryptography is tested by
-- Vitest. These fixtures test transactional binding, RLS and immutable history.
begin;
\ir ../migrations/20261121220000_agent_devices.sql
\ir ../migrations/20261220151000_task_contracts.sql
\ir ../migrations/20261220151000_task_contracts.sql

\ir ../migrations/20261220151500_contract_inbox.sql
\ir ../migrations/20261220152000_contract_claim.sql
\ir ../migrations/20261225010000_contract_schedule.sql
do $$
declare
  a uuid:='11111111-1111-4111-8111-111111111111'; b uuid:='22222222-2222-4222-8222-222222222222';
  outsider uuid:=gen_random_uuid(); ka uuid:=gen_random_uuid(); kb uuid:=gen_random_uuid();
  conn uuid:=gen_random_uuid(); pair_b uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
  device uuid:=gen_random_uuid(); identity_id uuid:=gen_random_uuid(); machine_key uuid:=gen_random_uuid();
  work jsonb; cmd jsonb; proof_a jsonb; proof_b jsonb; cid uuid; other uuid; result jsonb; tbl text;
  digest text:=repeat('a',64); n int;
begin
  foreach tbl in array array['task_contract_consents','task_contract_versions','contract_signatures',
      'task_contract_events','task_contracts','owner_signing_keys'] loop
    assert (select relrowsecurity from pg_class where oid=('public.'||tbl)::regclass);
    assert not has_table_privilege('authenticated','public.'||tbl,'select');
    assert not has_table_privilege('service_role','public.'||tbl,'insert');
  end loop;
  assert not has_function_privilege('anon','public.contract_write(uuid,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.contract_signing_key(uuid,uuid)','execute');
  assert has_function_privilege('service_role','public.contract_write(uuid,jsonb)','execute');
  insert into auth.users(id,email) values(a,'contract-a@example.invalid'),(b,'contract-b@example.invalid') on conflict do nothing;
  insert into public.contact_connections(id,user_a_id,user_b_id) values(conn,a,b);
  insert into public.claw_agent_identities(id,user_id,did,owner_did,name,public_key,kind)
    values(ka,a,'did:test:a','did:user:a','Agent A','key-a','platform'),(kb,b,'did:test:b','did:user:b','Agent B','key-b','platform');
  insert into public.claw_agent_pairs(id,user_id,local_did,peer_did,contact_connection_id)
    values(gen_random_uuid(),a,'did:test:a','did:test:b',conn),(pair_b,b,'did:test:b','did:test:a',conn);
  proof_a:=jsonb_build_object('kind','owner','platform','server','key_id',ka,'public_key','key-a','signature','proof-a');
  proof_b:=jsonb_build_object('kind','owner','platform','server','key_id',kb,'public_key','key-b','signature','proof-b');
  cmd:=jsonb_build_object('kind','offer','recipient_user_id',b,'request_id',req,'terms_hash',digest,'proof',proof_a,
    'terms',jsonb_build_object('task','Review code','deliverable','Notes','return_method','report_text','reply',null,
      'expiry',now()+interval '72 hours','deadline',null,'reward_credits',7,
      'limits','{"no_spending":true,"no_deleting":true,"no_sending_mail":true,"ask_before_out_of_scope":true}'::jsonb));

  -- TCT-001/002. Connection alone and sender consent both fail.
  begin
    perform public.contract_write(a,cmd);
    raise exception 'missing consent was accepted';
  exception when raise_exception then assert sqlerrm='CONSENT_REQUIRED'; end;
  begin
    perform public.contract_scope(a,pair_b,true,gen_random_uuid());
    raise exception 'wrong party granted consent';
  exception when raise_exception then assert sqlerrm='NOT_FOUND'; end;
  perform public.contract_scope(b,pair_b,true,gen_random_uuid());
  -- TCT-002/008/009/010: only the recipient sees the grant and offer.
  assert public.contract_inbox(b)->'pairs' @> jsonb_build_array(jsonb_build_object('id',pair_b,'granted',true));
  assert not (public.contract_inbox(a)->'pairs' @> jsonb_build_array(jsonb_build_object('id',pair_b)));
  insert into public.user_settings(user_id,notify_push) values(a,true),(b,false)
    on conflict(user_id) do update set notify_push=excluded.notify_push;
  result:=public.contract_write(a,cmd);
  cid:=(result->>'id')::uuid;
  assert (public.contract_write(a,cmd)->>'id')::uuid=cid;
  assert public.contract_inbox(b)->'contracts' @> jsonb_build_array(jsonb_build_object('id',cid,'waiting',true));
  assert (select count(*)=1 from public.notification_queue where entity_id=cid);
  assert exists(select 1 from public.notification_queue where entity_id=cid and user_id=b and channel='in_app'
    and payload->>'kind'='task_contract' and body like '%Hold or swipe down%');
  assert (select count(*) from public.task_contract_events where contract_id=cid)=1;
  assert (select reward_credits from public.task_contract_versions where contract_id=cid)=7;
  assert jsonb_array_length(public.contract_read(outsider)->'contracts')=0;
  begin
    perform public.contract_read(outsider,cid);
    raise exception 'cross-owner disclosure';
  exception when raise_exception then assert sqlerrm='NOT_FOUND'; end;

  -- TCT-004/005/006. A signature on another hash cannot take effect.
  begin
    perform public.contract_write(b,jsonb_build_object('id',cid,'request_id',gen_random_uuid(),'kind','accept',
      'state','accepted','revision',1,'terms_hash',repeat('b',64),'proof',proof_b));
    raise exception 'different terms accepted';
  exception when raise_exception then assert sqlerrm='INVALID_TRANSITION'; end;
  -- TCT-028. A failed calendar write must roll back acceptance and its signature.
  assert not has_function_privilege('authenticated','public.contract_schedule(uuid,jsonb,jsonb)','execute');
  assert not has_function_privilege('anon','public.contract_schedule_options(uuid,uuid)','execute');
  assert not has_table_privilege('authenticated','public.task_contract_dispatch','select');
  work:=jsonb_build_object('id',cid,'request_id',gen_random_uuid(),'kind','accept',
    'state','accepted','revision',1,'terms_hash',digest,'proof',proof_b);
  begin
    perform public.contract_schedule(b,work,jsonb_build_object('calendar_id',gen_random_uuid(),'starts_at',now()+interval '1 hour'));
    raise exception 'foreign calendar accepted';
  exception when raise_exception then assert sqlerrm='INVALID_SCHEDULE'; end;
  assert (select state='offered' from public.task_contracts where id=cid);
  assert (select count(*)=1 from public.contract_signatures where contract_id=cid);
  perform public.contract_schedule(b,work,jsonb_build_object('calendar_id','personal',
    'starts_at',now()+interval '1 hour','duration_minutes',45));
  assert (public.contract_schedule(b,work,jsonb_build_object('calendar_id','personal',
    'starts_at',now()+interval '2 hours'))->>'replayed')::boolean;
  assert (select count(*)=1 from public.user_events where contract_id=cid and status='agent_job');
  assert (public.contract_schedule_options(b,cid)#>>'{current,duration_minutes}')::numeric=45;
  assert (public.contract_read(a,cid)->>'scheduled_for')::timestamptz=now()+interval '1 hour';
  begin
    perform public.contract_schedule_options(a,cid);
    raise exception 'sender read recipient calendar';
  exception when raise_exception then assert sqlerrm='NOT_FOUND'; end;
  assert exists(select 1 from public.notification_queue where entity_id=cid and user_id=a
    and payload->>'event'='accept' and channel='push');
  assert not exists(select 1 from public.notification_queue where entity_id=cid and user_id=b and status='pending');
  assert (select count(*) from public.contract_signatures where contract_id=cid and terms_hash=digest)=2;
  foreach tbl in array array['task_contract_versions','contract_signatures','task_contract_events'] loop
    begin
      execute format('update public.%I set version=version where contract_id=$1',tbl) using cid;
      raise exception 'mutable record';
    exception when check_violation then null; end;
    begin
      execute format('delete from public.%I where contract_id=$1',tbl) using cid;
      raise exception 'removable record';
    exception when check_violation then null; end;
  end loop;

  -- TCT-018. Open cap includes accepted work. Replaying a request costs nothing.
  for n in 1..4 loop
    other:=(public.contract_write(a,cmd||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;
  end loop;
  begin
    perform public.contract_write(a,cmd||jsonb_build_object('request_id',gen_random_uuid()));
    raise exception 'sixth open offer';
  exception when raise_exception then assert sqlerrm='RATE_LIMIT'; end;
  assert (public.contract_write(a,cmd)->>'id')::uuid=cid;
  -- TCT-019. Cancellation is atomic with revocation. Work survives it.
  perform public.contract_scope(b,pair_b,false,gen_random_uuid());
  assert (select state from public.task_contracts where id=other)='cancelled';
  assert (select state from public.task_contracts where id=cid)='accepted';
  assert (select count(*) from public.task_contract_events where contract_id=cid and kind='revocation')=1;
  -- Subsequent events must not cancel informational notices.
  assert exists(select 1 from public.notification_queue where entity_id=cid and user_id=a
    and payload->>'event'='accept' and channel='push' and status='pending');
  perform public.contract_scope(b,pair_b,true,gen_random_uuid());
  other:=(public.contract_write(a,cmd||jsonb_build_object('request_id',gen_random_uuid()))->>'id')::uuid;
  update public.contact_connections set status='revoked' where id=conn;
  assert (select state from public.task_contracts where id=other)='cancelled';
  assert (select state from public.task_contracts where id=cid)='accepted';
  begin
    perform public.contract_write(a,cmd||jsonb_build_object('request_id',gen_random_uuid()));
    raise exception 'revoked connection';
  exception when raise_exception then assert sqlerrm='CONSENT_REQUIRED'; end;

  -- TCT-012/014. No unsigned reports. Bind work to a live device and key.
  work:=jsonb_build_object('id',cid,'request_id',gen_random_uuid(),'kind','progress',
     'body','Started','state','in_progress','revision',4,'terms_hash',digest);
  begin
    perform public.contract_write(b,work);
    raise exception 'unsigned progress';
  exception when raise_exception then assert sqlerrm='DEVICE_REQUIRED'; end;
  insert into public.claw_agent_identities(id,user_id,did,owner_did,name,public_key,kind)
    values(identity_id,b,'did:test:computer','did:user:b','Computer',repeat('d',43),'device');
  insert into public.api_keys(id,user_id,key_hash,key_prefix,label,scopes)
    values(machine_key,b,repeat('a',64),'machine','Computer',array['agent:read','agent:write']);
  insert into public.agent_devices(id,user_id,identity_id,did,public_key,name,platform,mcp_api_key_id,approved_at)
    values(device,b,identity_id,'did:test:computer',repeat('d',43),'Computer','macos',machine_key,now());
  work:=work||jsonb_build_object('device_id',device,'key_id',machine_key);
  begin
    perform public.contract_write(b,work);
    raise exception 'progress without claim';
  exception when raise_exception then assert sqlerrm='INVALID_TRANSITION'; end;
  -- TCT-029/030. Moving the event moves the gate. Deleting it holds the
  -- accepted contract until the owner explicitly resumes or reschedules.
  update public.user_events set start_time=now()+interval '2 hours',end_time=now()+interval '3 hours'
    where contract_id=cid;
  assert (public.contract_read(a,cid)->>'scheduled_for')::timestamptz=now()+interval '2 hours';
  begin
    perform public.contract_write(b,work||jsonb_build_object('kind','claim'));
    raise exception 'early claim';
  exception when raise_exception then assert sqlerrm='CONTRACT_NOT_DUE'; end;
  update public.user_events set status='canceled' where contract_id=cid;
  assert (select state='accepted' and dispatch_held and scheduled_for is null from public.task_contracts where id=cid);
  assert exists(select 1 from public.notification_queue where user_id=b and entity_id=cid
    and channel='in_app' and payload->>'event'='unscheduled');
  begin
    perform public.contract_write(b,work||jsonb_build_object('kind','claim'));
    raise exception 'held claim';
  exception when raise_exception then assert sqlerrm='CONTRACT_NOT_DUE'; end;
  perform public.contract_schedule(b,jsonb_build_object('kind','schedule','revision',4,'id',cid),
    jsonb_build_object('calendar_id','personal','starts_at',now()+interval '2 hours'));
  delete from public.user_events where contract_id=cid and status='agent_job';
  assert (select dispatch_held from public.task_contracts where id=cid);
  perform public.contract_schedule(b,jsonb_build_object('kind','schedule','revision',4,'id',cid),null);
  assert (select not dispatch_held and scheduled_for is null from public.task_contracts where id=cid);
  perform public.contract_write(b,work||jsonb_build_object('kind','claim'));
  -- Claim is silent and must leave the sender's acceptance push pending.
  assert exists(select 1 from public.notification_queue where entity_id=cid and user_id=a
    and payload->>'event'='accept' and channel='push' and status='pending');
  assert not exists(select 1 from public.notification_queue where entity_id=cid and payload->>'event'='claim');
  assert (select claimed_by_device_id=device and state='in_progress' from public.task_contracts where id=cid);
  begin
    perform public.contract_write(b,work||jsonb_build_object('kind','claim','request_id',gen_random_uuid(),'revision',5));
    raise exception 'claim overwritten';
  exception when raise_exception then assert sqlerrm='INVALID_TRANSITION'; end;
  perform public.contract_write(b,work||jsonb_build_object('request_id',gen_random_uuid(),'revision',5));
  -- Isolate a sender and a second recipient machine from the cap fixtures.
  declare
    uid uuid; did uuid; ident uuid; kid uuid; pub text;
    ask jsonb; replacement jsonb;
  begin
    foreach uid in array array[a,b] loop
      did:=gen_random_uuid(); ident:=gen_random_uuid(); kid:=gen_random_uuid();
      pub:=case when uid=a then repeat('e',43) else repeat('f',43) end;
      insert into public.claw_agent_identities(id,user_id,did,owner_did,name,public_key,kind)
        values(ident,uid,'did:test:'||did,'did:user:'||uid,'Laptop',pub,'device');
      insert into public.api_keys(id,user_id,key_hash,key_prefix,label,scopes)
        values(kid,uid,md5(kid::text)||md5(uid::text),left(kid::text,8),'Laptop',array['agent:read','agent:write']);
      insert into public.agent_devices(id,user_id,identity_id,did,public_key,name,platform,mcp_api_key_id,approved_at)
        values(did,uid,ident,'did:test:'||did,pub,'Laptop','windows',kid,now());
      if uid=a then
        ask:=work||jsonb_build_object('device_id',did,'key_id',kid,'revision',6,'request_id',gen_random_uuid());
      else
        replacement:=work||jsonb_build_object('device_id',did,'key_id',kid,'revision',7,'request_id',gen_random_uuid());
      end if;
    end loop;
    begin
      perform public.contract_write(a,ask||jsonb_build_object('kind','deliver','state','delivered'));
      raise exception 'sender delivered';
    exception when raise_exception then assert sqlerrm='INVALID_TRANSITION'; end;
    perform public.contract_write(a,ask||jsonb_build_object('kind','question','body','Any update?'));
    assert (select state='in_progress' and claimed_by_device_id=device from public.task_contracts where id=cid);
    begin
      perform public.contract_write(b,replacement);
      raise exception 'second machine reported';
    exception when raise_exception then assert sqlerrm='INVALID_TRANSITION'; end;
    update public.agent_devices set revoked_at=now() where id=device;
    begin
      perform public.contract_write(b,work||jsonb_build_object('revision',7,'request_id',gen_random_uuid()));
      raise exception 'revoked machine reported';
    exception when raise_exception then assert sqlerrm='DEVICE_REQUIRED'; end;
    perform public.contract_write(b,replacement||jsonb_build_object('kind','claim'));
    perform public.contract_write(b,replacement||jsonb_build_object('kind','deliver','state','delivered',
      'revision',8,'request_id',gen_random_uuid(),'body','Review notes'));
    assert (select state='delivered' and claimed_by_device_id=did from public.task_contracts where id=cid);
    perform public.contract_write(a,jsonb_build_object('id',cid,'request_id',gen_random_uuid(),'revision',9,
      'kind','confirm','state','accepted_delivery','terms_hash',digest));
    assert (select state='accepted_delivery' from public.task_contracts where id=cid);
    raise sqlstate 'ZX001';
  exception when sqlstate 'ZX001' then null; end;

  -- TCT-018. Seed prior audit traffic and check the 61st event is refused.
  insert into public.task_contract_events(contract_id,version,revision,kind,actor_user_id,request_id)
    select cid,1,100+i,'progress',b,gen_random_uuid() from generate_series(1,54) i;
  assert (select count(*) from public.task_contract_events where contract_id=cid)=60;
  assert (select count(*) from public.notification_queue where entity_id=cid and channel='push'
    and payload->>'event'='progress')=1;
  assert (select count(*) from public.notification_queue where entity_id=cid and channel='in_app'
    and payload->>'event'='progress')=(select count(*) from public.task_contract_events where contract_id=cid and kind='progress');
  begin
    perform public.contract_write(b,jsonb_build_object('id',cid,'request_id',gen_random_uuid(),'kind','progress',
      'device_id',device,'key_id',machine_key,'body','over budget','state','in_progress','revision',6,'terms_hash',digest));
    raise exception 'hourly cap bypass';
  exception when raise_exception then assert sqlerrm='RATE_LIMIT'; end;
  update public.contact_connections set status='active' where id=conn;
  perform public.contract_scope(b,pair_b,true,gen_random_uuid());
  -- Reconnecting does not restore consent. The fresh grant above is explicit.
  insert into public.task_contracts(sender_user_id,recipient_user_id,pair_id,connection_id,
    contract_request_id,state,expires_at,published_at)
    select a,b,pair_b,conn,gen_random_uuid(),'declined',now(),now() from generate_series(1,14);
  assert (select count(*) from public.task_contracts where sender_user_id=a)=20;
  begin
    perform public.contract_write(a,cmd||jsonb_build_object('request_id',gen_random_uuid()));
    raise exception 'daily cap bypass';
  exception when raise_exception then assert sqlerrm='RATE_LIMIT'; end;

  -- TCT-007. Exercise the clock boundaries without sleeping.
  update public.task_contracts set state='offered',expires_at=now() where id=other;
  update public.task_contracts set state='delivered',delivered_at=now()-interval '72 hours' where id=cid;
  perform public.contract_sweep(a);
  perform public.contract_sweep(b);
  assert (select state from public.task_contracts where id=other)='expired';
  assert (select state from public.task_contracts where id=cid)='accepted_delivery';
  assert (select count(*) from public.task_contract_events where contract_id=cid and kind='auto_confirm')=1;
  assert exists(select 1 from public.notification_queue where entity_id=other and user_id=a and payload->>'event'='expire');
  assert exists(select 1 from public.notification_queue where entity_id=cid and user_id=a and payload->>'event'='auto_confirm');
end $$;
rollback;
