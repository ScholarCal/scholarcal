-- CRD-007..012. Run in a disposable database after the phase 1 and 2 migrations.
begin;
do $$
declare
  u uuid := gen_random_uuid();
  agent uuid := gen_random_uuid();
  wallet uuid;
  older uuid;
  newer uuid;
  q jsonb;
  op uuid;
  retry uuid;
begin
  insert into auth.users(id,email) values(u,'wallet-test@example.invalid');
  insert into api_keys(id,user_id,key_hash,key_prefix,label,scopes,created_at)
    values(agent,u,repeat('a',64),'sc-test','test',array['agent:write'],now());
  assert not has_table_privilege('authenticated','credit_agent_policies','UPDATE');
  assert not has_function_privilege('anon','credit_finish(uuid,uuid,integer,jsonb,jsonb,numeric)','EXECUTE');
  assert credit_snapshot(u)->>'balance'='100';
  assert not exists(select from credit_wallets where account_id=u);
  q := credit_quote('ai_scheduling',1);
  begin
    perform credit_reserve(u,'stale',q||jsonb_build_object('expires',now()-interval '1 minute'));
    raise exception 'accepted expired price';
  exception when raise_exception then assert sqlerrm='QUOTE_EXPIRED'; end;
  op := (credit_reserve(u,'first',q)->>'id')::uuid;
  select id into strict wallet from credit_wallets where account_id=u and status='active';
  assert credit_snapshot(u)->>'balance'='97';
  begin
    perform credit_reserve(u,'first',q);
    raise exception 'duplicate';
  exception when raise_exception then assert sqlerrm='CREDIT_REPLAY'; end;
  begin
    perform credit_finish(u,op,4);
    raise exception 'excess settlement';
  exception when raise_exception then assert sqlerrm='INVALID_ACTUAL'; end;
  perform credit_finish(u,op,2);
  perform credit_finish(u,op,2);
  assert credit_snapshot(u)->>'balance'='98';
  insert into credit_grants(wallet_id,source,source_ref,issued_credits,available_credits,valid_from)
    values(wallet,'purchase','old',4,4,now()-interval '2 days') returning id into older;
  insert into credit_grants(wallet_id,source,source_ref,issued_credits,available_credits,valid_from)
    values(wallet,'purchase','new',5,5,now()-interval '1 day') returning id into newer;
  op := (credit_reserve(u,'large',credit_quote('ai_scheduling',34))->>'id')::uuid;
  assert (select held_credits=4 from credit_grants where id=older);
  assert (select held_credits=0 from credit_grants where id=newer);
  begin
    perform credit_reserve(u,'over',credit_quote('youtube_summary',1));
    raise exception 'overspent';
  exception when raise_exception then assert sqlerrm='INSUFFICIENT_CREDITS'; end;
  perform credit_finish(u,op,99);
  assert (select available_credits=3 from credit_grants where id=older);
  assert (select count(*)=1 from credit_grants where wallet_id=wallet and source='monthly');

  insert into credit_agent_policies(key_id,monthly_cap) values(agent,3);
  begin
    perform credit_reserve(u,'forbidden',q,agent,true);
    raise exception 'writes allowed';
  exception when raise_exception then assert sqlerrm='AGENT_WRITE_FORBIDDEN'; end;
  update credit_agent_policies set allow_writes=true where key_id=agent;
  op := (credit_reserve(u,'key',q,agent,true)->>'id')::uuid;
  begin
    perform credit_reserve(u,'other',q,agent,true);
    raise exception 'held funds ignored';
  exception when raise_exception then assert sqlerrm='AGENT_SPEND_CAP_REACHED'; end;
  update credit_operations set hold_expires_at=now()-interval '1 second' where id=op;
  perform credit_reconcile();
  assert credit_snapshot(u)->>'balance'='8';
  retry := (credit_reserve(u,'key',q,agent,true)->>'id')::uuid;
  assert retry<>op;
  perform credit_finish(u,op,null);
  perform credit_finish(u,retry,3);
  assert credit_snapshot(u)->>'balance'='5';
  assert (select sum(held_delta)=0 from credit_ledger where wallet_id=wallet);
  assert (select sum(available_delta)=-4 from credit_ledger where wallet_id=wallet);
end $$;

do $$
declare
  u uuid := gen_random_uuid();
  op uuid;
begin
  insert into auth.users(id,email) values(u,'dev-test@example.invalid');
  insert into billing_provider_subscriptions(user_id,provider,external_subscription_id,product_key,
    billing_tier,status,current_period_start,current_period_end)
    values(u,'admin',u::text,'internal','team_max','active',now()-interval '3 days',now()+interval '1 year');
  assert (select amount=1200 and starts=now()-interval '3 days' and ends=starts+interval '1 month'
          from credit_period(u));
  update billing_provider_subscriptions set billing_tier='dev' where user_id=u;
  op := (credit_reserve(u,'dev',credit_quote('ai_scheduling',1))->>'id')::uuid;
  perform credit_finish(u,op,3);
  assert (select actual_credits=0 from credit_operations where id=op);
  assert not exists(select from credit_grants g join credit_wallets w on w.id=g.wallet_id where w.account_id=u);
  assert credit_snapshot(u)->>'unlimited'='true';
end $$;

-- CRD-010: three verified segments, 20 + 20 + 21 seconds, two started
-- minutes. A stale claim must not complete the job or debit its hold.
do $$
declare
  u uuid := gen_random_uuid();
  recording uuid := gen_random_uuid();
  job uuid;
  token uuid;
  op uuid;
  duration integer;
  audio jsonb;
begin
  insert into auth.users(id,email) values(u,'audio-wallet-test@example.invalid');
  insert into meeting_sessions(id,user_id,title,status) values(recording,u,'test','scheduled');
  for i in 1..3 loop
    duration := case when i=3 then 21 else 20 end;
    token := gen_random_uuid();
    insert into meeting_audio_segment_jobs(user_id,meeting_id,segment_index,audio_sha256,
      verified_duration_seconds,units,attempt_token,lease_expires_at)
      values(u,recording,i,repeat('b',64),duration,1,token,now()+interval '1 minute')
      returning id into job;
    op := (credit_reserve(u,'segment:'||i,credit_quote('meeting_transcription',1),
      null,false,recording,duration)->>'id')::uuid;
    audio := jsonb_build_object('job',job,'token',token,'text','verified transcript');
    begin
      perform credit_finish(u,op,2,audio||jsonb_build_object('token',gen_random_uuid()));
      raise exception 'accepted stale attempt';
    exception when raise_exception then assert sqlerrm='AUDIO_SEGMENT_ATTEMPT_STALE'; end;
    perform credit_finish(u,op,2,audio);
    assert (select status='succeeded' and usage_reservation_id is null
      from meeting_audio_segment_jobs where id=job);
    assert (credit_snapshot(u)->>'balance')::integer = (case when i=3 then 96 else 98 end);
  end loop;
end $$;
rollback;
