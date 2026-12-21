-- HWD-001..008. Disposable CI baseline only.
\ir ../migrations/20261215010000_hardware_devices.sql
\ir ../migrations/20261215010000_hardware_devices.sql
begin;
insert into auth.users(id,email) values
 ('a1111111-1111-4111-8111-111111111111','hwd1@example.invalid'),
 ('a2222222-2222-4222-8222-222222222222','hwd2@example.invalid');

do $$
declare
  u uuid := 'a1111111-1111-4111-8111-111111111111';
  other_user uuid := 'a2222222-2222-4222-8222-222222222222';
  d uuid := gen_random_uuid();
  second_board uuid := gen_random_uuid();
  root uuid := gen_random_uuid();
  child uuid := gen_random_uuid();
  binding uuid;
  cmd uuid;
  res jsonb;
  t text;
begin
  foreach t in array array['hardware_devices','hardware_commands','hardware_event_actions'] loop
    assert (select relrowsecurity from pg_class where oid=t::regclass);
    assert not has_table_privilege('authenticated', t, 'INSERT,UPDATE,DELETE');
    assert not has_table_privilege('anon', t, 'SELECT');
  end loop;
  assert not has_column_privilege('authenticated','hardware_devices','token_hash','SELECT');
  assert not has_column_privilege('authenticated','hardware_devices','pairing_code_hash','SELECT');
  assert not has_function_privilege('authenticated','hardware_poll(text)','EXECUTE');
  insert into hardware_devices(id,user_id,name,capabilities,pairing_code_hash,pairing_expires_at) values
    (d,u,'lamp','{light}','code',now()+interval '15 min'),
    (second_board,u,'other','{light}','old',now()-interval '1 sec');
  assert hardware_claim('old','x','ip','hw','1','{light}')->>'code'='INVALID_PAIRING';
  assert hardware_claim('code','x','ip','hw','1','{speaker}')->>'code'='INVALID_PAIRING';
  assert hardware_claim('code','token','ip','hw','1','{light}')->>'device_id'=d::text;
  assert hardware_claim('code','x','ip','hw','1','{light}')->>'code'='INVALID_PAIRING';
  assert (select pairing_code_hash is null and hardware_id='hw' and firmware='1' from hardware_devices where id=d);
  for i in 1..5 loop
    assert hardware_claim('bad','x','ip2','hw','1','{light}')->>'code'='INVALID_PAIRING';
  end loop;
  assert hardware_claim('bad','x','ip2','hw','1','{light}')->>'code'='RATE_LIMITED';
  update hardware_attempts set attempted_at=now()-interval '10 minutes' where bucket='claim:ip2';
  assert hardware_claim('bad','x','ip2','hw','1','{light}')->>'code'='INVALID_PAIRING';

  assert hardware_submit(other_user,d,'light.set','{"on":true}','app','key',null,null,0)->>'code'='NOT_FOUND';
  assert hardware_submit(u,d,'speaker.chime','{"pattern":"alert"}','app','key',null,null,0)->>'code'='CAPABILITY_MISSING';
  res := hardware_submit(u,d,'light.set','{"on":true}','connected_agent','key',now()-interval '9 min',null,0);
  cmd := (res#>>'{command,id}')::uuid;
  assert cmd is not null;
  assert hardware_submit(u,d,'light.set','{"on":false}','app','key',null,null,0)->>'code'='KEY_CONFLICT';
  assert hardware_submit(u,d,'light.set','{"on":true}','connected_agent','key',null,null,0)#>>'{command,id}'=cmd::text;
  assert (select expires_at=run_at+interval '10 min' and source='connected_agent' from hardware_commands where id=cmd);
  for i in 1..5 loop
    perform hardware_submit(u,d,'light.set','{"on":true}','app','due'||i,now()-i*interval '1 min',null,0);
  end loop;
  perform hardware_submit(u,d,'light.set','{"on":true}','app','late',now()-interval '11 min',null,0);
  perform hardware_submit(u,d,'light.set','{"on":true}','app','later',now()+interval '1 min',null,0);
  perform hardware_submit(u,second_board,'light.set','{"on":true}','app','foreign',null,null,0);
  update hardware_devices set token_hash='second' where id=second_board;
  assert hardware_result('token',cmd,'{"status":"done"}')->>'code'='NOT_FOUND';
  res := hardware_poll('token');
  assert res->>'poll_after_ms'='3000' and res->>'server_time' is not null;
  assert jsonb_array_length(res->'commands')=5 and res#>>'{commands,0,id}'=cmd::text;
  assert res#>'{commands,0}'=jsonb_build_object('id',cmd,'action','light.set','params','{"on":true}'::jsonb);
  assert hardware_poll('token')->>'code'='RATE_LIMITED';
  assert (select status='expired' from hardware_commands where idempotency_key='late');
  assert (select count(*)=3 from hardware_commands where status='queued');
  assert hardware_result('second',cmd,'{"status":"done"}')->>'code'='NOT_FOUND';
  assert hardware_result('token',cmd,'{"status":"done","state":{"on":true}}')->>'ok'='true';
  assert hardware_result('token',cmd,'{"status":"failed"}')->>'code'='NOT_FOUND';
  assert (select last_state='{"on":true}' and last_seen_at is not null from hardware_devices where id=d);
  assert (select result->>'status'='done' and status='done' from hardware_commands where id=cmd);
  update hardware_devices set last_seen_at=now()-interval '2 sec' where id=d;
  res := hardware_poll('token');
  assert jsonb_array_length(res->'commands')=1;
  cmd := (res#>>'{commands,0,id}')::uuid;
  assert hardware_result('token',cmd,'{"status":"failed","error":"busy"}')->>'ok'='true';
  assert (select result->>'error'='busy' and status='failed' from hardware_commands where id=cmd);
  assert (select last_state='{"on":true}' from hardware_devices where id=d);

  insert into user_events(id,user_id,title,start_time,end_time,status) values
    (root,u,'Root',now()+interval '1 day',now()+interval '25 hours','confirmed'),
    (gen_random_uuid(),other_user,'Other',now()+interval '1 day',now()+interval '25 hours','confirmed');
  assert hardware_submit(u,d,'light.set','{"on":true}','calendar',null,null,
    (select id from user_events where user_id=other_user limit 1),0)->>'code'='NOT_FOUND';
  res := hardware_submit(u,d,'light.set','{"on":true}','calendar',null,null,root,-5);
  binding := (res#>>'{event_action,id}')::uuid;
  assert binding is not null;
  assert (select count(*)=1 from hardware_commands where event_action_id=binding
    and run_at=now()+interval '23 hours 55 minutes' and status='queued');
  insert into user_events(id,user_id,parent_event_id,title,start_time,end_time,status)
    values (child,u,root,'Child',now()+interval '2 days',now()+interval '49 hours','confirmed');
  assert (select count(*)=2 from hardware_commands where status='queued' and source='calendar');
  update user_events set start_time=start_time+interval '10 min' where id=child;
  assert (select run_at=now()+interval '2 days 5 minutes' from hardware_commands where event_id=child);
  update user_events set status='completed' where id=child;
  assert (select status='cancelled' from hardware_commands where event_id=child);
  delete from hardware_event_actions where id=binding;
  assert (select status='cancelled' from hardware_commands where event_id=root);
  update user_events set status='confirmed' where id=child;
  perform hardware_submit(u,d,'light.set','{"on":true}','calendar',null,null,root,5);
  assert (select count(*)=2 from hardware_commands where status='queued' and source='calendar');
  update user_events set status='canceled' where id=root;
  assert not exists(select from hardware_commands where status='queued' and source='calendar');
  update hardware_devices set revoked_at=now() where id=d;
  assert hardware_poll('token')->>'code'='UNAUTHORIZED';
  assert not exists(select from hardware_commands where device_id=d and status='queued');
  for i in 1..60 loop
    res := hardware_submit(u,second_board,'light.set','{"on":true}','app','limit'||i,null,null,0);
    assert (res->>'code'='RATE_LIMITED') is true or res ? 'command';
    exit when res ? 'code';
  end loop;
  assert res->>'code'='RATE_LIMITED';
  assert (select count(*)=58 from hardware_commands where source <> 'calendar');
  update hardware_attempts set attempted_at=now()-interval '1 minute' where bucket='send:'||u;
  assert hardware_submit(u,second_board,'light.set','{"on":true}','app','after-window',null,null,0) ? 'command';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','a2222222-2222-4222-8222-222222222222', true);
do $$ begin
  assert not exists(select id from hardware_devices);
  assert not exists(select id from hardware_commands);
  assert not exists(select id from hardware_event_actions);
end $$;
select set_config('request.jwt.claim.sub','a1111111-1111-4111-8111-111111111111', true);
do $$ begin
  assert exists(select id from hardware_devices);
  assert exists(select id from hardware_commands);
  assert exists(select id from hardware_event_actions);
end $$;
rollback;
