-- Queue inside the event transaction. This also covers lazy expiry, cron and
-- contact revocation, which have no request handler to send a notification.
create or replace function public.contract_notice() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  c public.task_contracts; t jsonb; target uuid; peer uuid; label text;
  title_text text; content text; meta jsonb; until_at timestamptz;
  actionable boolean:=new.kind in ('offer','counter'); allow_push boolean;
begin
  if new.kind='claim' then return new; end if;
  -- Only superseded prompts expire. Informational updates remain queued.
  select * into strict c from public.task_contracts where id=new.contract_id;
  select terms into strict t from public.task_contract_versions where contract_id=c.id and version=new.version;
  update public.notification_queue set status='canceled'
    where entity_type='agent_message' and entity_id=c.id and status in ('pending','retry','processing')
      and payload->>'kind' in ('task_contract','contract_draft');
  foreach target in array array[c.sender_user_id,c.recipient_user_id] loop
    if target=c.recipient_user_id and c.published_at is null then continue; end if;
    if new.kind not in ('draft','revocation','accept','decline','expire','confirm','auto_confirm')
      and new.actor_user_id=target then continue; end if;
    if new.kind in ('accept','decline') and target=c.recipient_user_id and new.actor_user_id=target then continue; end if;
    peer:=case when target=c.sender_user_id then c.recipient_user_id else c.sender_user_id end;
    select left(regexp_replace(coalesce(nullif(raw_user_meta_data->>'full_name',''),email,'Contact'),'[[:cntrl:]]',' ','g'),60)
      into label from auth.users where id=peer;
    label:=coalesce(label,'Contact');
    meta:=jsonb_build_object('kind',case when actionable then 'task_contract' when new.kind='draft' then 'contract_draft' else 'contract_update' end,
      'contract_id',c.id,'peer_name',label,'revision',new.revision::text,'event',new.kind,'deep_link','scholarcal://contracts/'||c.id,
      'url','/dashboard?contract='||c.id);
    until_at:=null;
    if actionable or new.kind='draft' then
      until_at:=c.expires_at;
      title_text:=case new.kind when 'draft' then 'Send this contract to '||label||'?'
        when 'offer' then 'Task offer from '||label else 'Counter from '||label end;
      content:=left(t->>'task',240)||case when length(t->>'task')>240 then '…' else '' end
        ||E'\nReturn '||left(t->>'deliverable',120)||' ('||replace(t->>'return_method','_',' ')||')'
        ||E'\nDue '||coalesce(t->>'deadline','any time')||' · Credits '||coalesce(t->>'reward_credits','none')
        ||E'\nExpires '||(t->>'expiry')
        ||E'\nLimits '||coalesce((select string_agg(replace(key,'_',' '),', ' order by key)
          from jsonb_each_text(t->'limits') where value='true'),'none')
        ||case when actionable then E'\nHold or swipe down for Accept / Decline' else E'\nOpen to review and send' end;
      meta:=meta||jsonb_build_object('expires_at',until_at,'whole_text',case when actionable and
        length(t->>'task')<=240 and length(t->>'deliverable')<=120 and t->>'reply' is null
        and (t->>'task') !~ '[[:cntrl:]]' and (t->>'deliverable') !~ '[[:cntrl:]]' and length(content)<=480 then '1' else '0' end);
    else
      title_text:=case new.kind when 'accept' then 'Contract accepted' when 'decline' then 'Contract declined'
        when 'expire' then 'Contract expired' when 'cancel' then 'Contract cancelled'
        when 'deliver' then 'Delivery ready · Confirm receipt or reopen'
        when 'confirm' then 'Delivery received' when 'auto_confirm' then 'Delivery automatically accepted'
        when 'progress' then 'Contract progress' when 'question' then 'Contract question'
        when 'revocation' then 'Delegation revoked · '||replace(c.state,'_',' ') else 'Contract update' end;
      content:=label||' · '||left(coalesce(new.body,t->>'task'),240);
    end if;
    -- Same notice policy as a2a_skill_request. The dispatch worker also
    -- checks preferences again and defers pushes through quiet hours.
    allow_push:=exists(select 1 from public.user_settings where user_id=target and notify_push is true)
      and (new.kind<>'progress' or not exists(select 1 from public.notification_queue where
        entity_id=c.id and user_id=target and channel='push' and payload->>'event'='progress'
        and created_at>now()-interval '1 hour'));
    insert into public.notification_queue(user_id,entity_type,entity_id,channel,title,body,payload,
      scheduled_for,expires_at,status,idempotency_key)
    select target,'agent_message',c.id,ch,title_text,content,meta,now(),until_at,'pending',
      concat('contract:',c.id,':',new.revision,':',target,':',ch)
    from unnest(array['in_app','push']) ch where ch='in_app' or allow_push
    on conflict(idempotency_key) do nothing;
  end loop;
  return new;
end $$;
revoke all on function public.contract_notice() from public,anon,authenticated;
drop trigger if exists contract_notice on public.task_contract_events;
create trigger contract_notice after insert on public.task_contract_events for each row execute function public.contract_notice();

-- A small projection for all open windows. Never return a peer's private drafts.
create or replace function public.contract_inbox(p_user uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  perform public.contract_sweep(p_user);
  return jsonb_build_object('contracts', coalesce((select jsonb_agg(x order by x.updated_at desc) from (
    select c.id,c.state,c.revision,c.updated_at,c.sender_user_id=p_user as sent,
      left(v.terms->>'task',120) as task,coalesce(u.raw_user_meta_data->>'full_name',u.email,'Contact') as peer,
      (c.state in ('offered','countered') and v.author_user_id<>p_user or
        c.state in ('draft','delivered') and c.sender_user_id=p_user) as waiting
    from public.task_contracts c join public.task_contract_versions v on v.contract_id=c.id and v.version=c.current_version
    left join auth.users u on u.id=case when c.sender_user_id=p_user then c.recipient_user_id else c.sender_user_id end
    where (c.sender_user_id=p_user or c.recipient_user_id=p_user and c.published_at is not null)
      and (c.state in ('draft','offered','countered','delivered','accepted','in_progress') or c.updated_at>now()-interval '7 days')
    ) x),'[]'::jsonb),
    'pairs',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'granted','delegate_tasks'=any(p.scopes),
      'peer',coalesce(u.raw_user_meta_data->>'full_name',u.email,'Contact'),'peer_id',u.id))
      from public.claw_agent_pairs p join public.contact_connections cc on cc.id=p.contact_connection_id and cc.status='active'
      join public.claw_agent_pairs q on q.contact_connection_id=cc.id and q.local_did=p.peer_did and q.peer_did=p.local_did
      join auth.users u on u.id=q.user_id
      where p.user_id=p_user and p.status='active' and q.status='active' and
        cc.user_a_id=least(p_user,q.user_id) and cc.user_b_id=greatest(p_user,q.user_id)), '[]'::jsonb));
end $$;
revoke all on function public.contract_inbox(uuid) from public,anon,authenticated;
grant execute on function public.contract_inbox(uuid) to service_role;
