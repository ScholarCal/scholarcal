-- Only the service may supply the pair resolved from the original delivery.
create or replace function public.apply_paired_move(p_sender uuid, p_peer uuid, p_move jsonb, p_action text)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  s agent_booking_negotiations;
  r agent_booking_negotiations;
  e user_events;
  mid text := p_move->>'id';
  proposed timestamptz := (p_move#>>'{proposed,start}')::timestamptz;
  finish timestamptz := (p_move#>>'{proposed,end}')::timestamptz;
  original timestamptz := (p_move#>>'{original,start}')::timestamptz;
  confirming boolean := p_action like 'confirm:%';
  restoring boolean := p_action = 'decline' or confirming;
  deferred boolean := false;
  retrying boolean;
  clash_key text;
  accepting boolean := p_action = 'accept';
  target timestamptz := case when restoring then original else proposed end;
  target_end timestamptz := case when restoring then (p_move#>>'{original,end}')::timestamptz else finish end;
  cid agent_booking_candidates.id%type;
  sid agent_booking_candidates.id%type;
  msg agent_booking_messages.message_type%type;
  clash record;
  auto_confirm boolean;
  moved user_events;
begin
  -- Opposite requests take the same locks in the same order. Recheck both
  -- snapshots after waiting, including the event times (ABA after acceptance).
  perform id from agent_booking_negotiations where id in (p_sender,p_peer) order by id for update;
  select * into strict s from agent_booking_negotiations where id=p_sender;
  select * into strict r from agent_booking_negotiations where id=p_peer;
  if s.host_agent_id <> r.guest_agent_id or r.host_agent_id <> s.guest_agent_id
     or s.id::text is distinct from p_move->>'sender' or s.owner_user_id=r.owner_user_id then
    raise exception 'Invalid meeting pair';
  end if;
  retrying := p_action='request' and s.metadata ? 'restoreMove';
  if confirming then
    if s.status <> 'agreed' or r.status <> 'agreed' or s.metadata->'restoreMove' is distinct from p_move then
      raise exception 'Stale restore';
    end if;
    update notification_queue set status='read',payload=payload||'{"confirmed":true}'::jsonb
      where user_id=s.owner_user_id and status='sent' and payload->>'restoreId'=mid
        and idempotency_key=substr(p_action,9);
    if not found then raise exception 'Unknown clash'; end if;
  elsif p_action='request' then
    if s.status <> 'agreed' or r.status <> 'agreed' then raise exception 'Meeting already under review'; end if;
  elsif accepting or restoring then
    if s.status <> 'countered' or r.status <> 'countered'
      or s.metadata->'pendingMove' is distinct from p_move
      or (r.metadata->'pendingMove')-'candidateId' is distinct from p_move then
      raise exception 'Stale reschedule request';
    end if;
    cid := r.metadata#>>'{pendingMove,candidateId}';
  else raise exception 'Invalid action';
  end if;

  select * into strict e from user_events where user_id=case when accepting then r.owner_user_id else s.owner_user_id end
    and last_command_id='a2a-negotiation:'||(p_move->>'task')||':user:'||user_id
    and source='negotiation'
    and ((confirming or retrying) and status='tentative' or not (confirming or retrying) and status='confirmed')
    and start_time=case when retrying then (s.metadata#>>'{restoreMove,proposed,start}')::timestamptz
      when restoring then proposed else original end for update;
  perform id from user_events where user_id=case when accepting then s.owner_user_id else r.owner_user_id end
    and last_command_id='a2a-negotiation:'||(p_move->>'task')||':user:'||user_id
    and source='negotiation' and status='confirmed'
    and start_time=case when accepting then proposed else original end for update;
  if not found then raise exception 'Peer event changed'; end if;

  if retrying then
    if s.metadata#>'{restoreMove,original}' is distinct from p_move->'original' then raise exception 'Stale retry'; end if;
    update notification_queue set status='read' where user_id=e.user_id and payload->>'restoreId'=s.metadata#>>'{restoreMove,id}';
  end if;
  select schedule_over_clashes into auto_confirm from user_settings where user_id=e.user_id;
  for clash in
    select id,title from user_events where user_id=e.user_id and id<>e.id
      and status in ('confirmed','scheduled','tentative','locked') and start_time<target_end and end_time>target
    union all
    select id,title from external_events where user_id=e.user_id and coalesce(status,'') not in ('canceled','cancelled')
      and start_time<target_end and end_time>target
  loop
    clash_key := 'paired-clash:'||mid||':'||case when restoring then 'decline' else p_action end||':'||clash.id;
    if confirming and exists (select 1 from notification_queue where user_id=e.user_id
        and idempotency_key=clash_key and payload->>'confirmed'='true') then continue; end if;
    if restoring and not coalesce(auto_confirm,false) then deferred := true; end if;
    insert into notification_queue(user_id,entity_type,entity_id,channel,title,body,payload,status,scheduled_for,sent_at,idempotency_key)
    values(e.user_id,'booking',case when accepting then r.id else s.id end,'in_app','Meeting clash',
      e.title||' overlaps '||clash.title||' at '||target,
      jsonb_build_object('kind','paired_clash','event_id',e.id,'confirmed',coalesce(auto_confirm,false))
        || case when deferred then jsonb_build_object('restoreId',mid,'task',p_move->>'task',
          'clashKey',clash_key,'meeting',e.title,'movedStart',proposed) else '{}'::jsonb end,
      'sent',now(),now(),clash_key)
    on conflict (idempotency_key) do nothing;
  end loop;
  if deferred then
    update user_events set status='tentative',version=coalesce(version,1)+1,updated_at=now()
      where id=e.id returning * into strict moved;
  else
    update user_events set status='confirmed',start_time=target,end_time=target_end,all_day=false,version=coalesce(version,1)+1,updated_at=now()
    where id=e.id returning * into strict moved;

  end if;
  if confirming then
    if not deferred then
      update agent_booking_negotiations set metadata=metadata-'restoreMove' where id=s.id;
      update notification_queue set status='read' where user_id=e.user_id and payload->>'restoreId'=mid;
    end if;
    return to_jsonb(moved);
  end if;
  if p_action='request' then
    insert into agent_booking_candidates(negotiation_id,proposed_by_agent_id,start_time,end_time,timezone,status,rank)
      values(r.id,s.host_agent_id,proposed,finish,p_move->>'timezone','proposed',0) returning id into cid;
    update agent_booking_negotiations set status='countered',metadata=(metadata-'restoreMove')||jsonb_build_object('pendingMove',
      case when id=r.id then p_move||jsonb_build_object('candidateId',cid) else p_move end)
      where id in (s.id,r.id);
    insert into a2a_inbound_requests(user_id,local_did,peer_did,message_id,skill,task_state,context_id,negotiation_id,response)
      values(r.owner_user_id,r.host_agent_id,s.host_agent_id,mid,'reschedule','input-required',mid,r.id,
        jsonb_build_object('negotiationId',r.id,'negotiationStatus','countered','availableCandidateCount',1));
    insert into notification_queue(user_id,entity_type,entity_id,channel,title,body,payload,status,scheduled_for,sent_at,idempotency_key)
      values(r.owner_user_id,'booking',r.id,'in_app','Meeting time change','Review '||r.title||' for '||proposed,
        jsonb_build_object('kind','a2a_reschedule','negotiation_id',r.id,'moveId',mid),'sent',now(),now(),'a2a-skill:'||s.host_agent_id||':'||mid);
    begin
      insert into agent_booking_messages(negotiation_id,from_agent_id,message_type,payload)
        values(s.id,s.host_agent_id,'counter',p_move||'{"source":"a2a_reschedule"}'::jsonb);
    exception when others then
      raise warning 'Paired move % audit unavailable (%)',mid,sqlstate;
    end;
  else
    if accepting then
      insert into agent_booking_candidates(negotiation_id,proposed_by_agent_id,start_time,end_time,timezone,status,rank)
        values(s.id,s.host_agent_id,proposed,finish,p_move->>'timezone','accepted',0) returning id into sid;
    end if;
    update agent_booking_negotiations set status='agreed',
      agreed_candidate_id=case when restoring then agreed_candidate_id when id=r.id then cid else sid end,
      metadata=(metadata-'pendingMove')||
        case when deferred and id=s.id then jsonb_build_object('restoreMove',p_move) else '{}'::jsonb end ||
        jsonb_build_object('lastMove',jsonb_build_object('id',mid,'decision',p_action,'candidateId',cid))
      where id in (s.id,r.id);
    update agent_booking_candidates set status=case when accepting then 'accepted' else 'rejected' end
      where id=cid and negotiation_id=r.id and start_time=proposed and end_time=finish and status='proposed';
    if not found then raise exception 'Stale candidate'; end if;
    msg := case when accepting then 'accept' else 'reject' end;
    insert into agent_booking_messages(negotiation_id,from_agent_id,message_type,payload)
      select id,r.host_agent_id,msg,jsonb_build_object('moveId',mid,'start',target,'end',target_end)
      from agent_booking_negotiations where id in (s.id,r.id);
    update a2a_inbound_requests set task_state='completed',viewed_at=now()
      where user_id=r.owner_user_id and negotiation_id=r.id and message_id=mid and task_state='input-required';
    if not found then raise exception 'Missing inbound request'; end if;
    update notification_queue set status='read' where user_id=r.owner_user_id and payload->>'moveId'=mid;
    insert into notification_queue(user_id,entity_type,entity_id,channel,title,body,payload,status,scheduled_for,sent_at,idempotency_key)
      values(s.owner_user_id,'booking',s.id,'in_app',case when accepting then 'Reschedule accepted' else 'Reschedule declined' end,
        s.title||case when accepting then ' moved to the new time.' when deferred then ' remains unconfirmed at the proposed time. Confirm each clash to restore or reschedule.' else ' returned to its original time.' end,
        jsonb_build_object('kind','a2a_scheduling_update','decision',p_action,'moveId',mid),'sent',now(),now(),'move-decision:'||mid);
  end if;
  return to_jsonb(moved);
end;
$$;
revoke all on function public.apply_paired_move(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.apply_paired_move(uuid,uuid,jsonb,text) to service_role;
