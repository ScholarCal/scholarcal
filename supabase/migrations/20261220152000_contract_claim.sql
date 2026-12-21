-- TCT-012/014. Replace the write RPC in place to keep its service-only ACL.
alter table public.task_contract_events drop constraint if exists task_contract_events_kind_check;
alter table public.task_contract_events add constraint task_contract_events_kind_check check
  (kind in ('draft','offer','counter','accept','decline','claim','progress','question','deliver',
            'cancel','confirm','auto_confirm','expire','revocation'));

create or replace function public.contract_write(p_user uuid,p_cmd jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  cid uuid:=(p_cmd->>'id')::uuid;
  req uuid:=(p_cmd->>'request_id')::uuid;
  recipient uuid:=(p_cmd->>'recipient_user_id')::uuid;
  device uuid:=(p_cmd->>'device_id')::uuid;
  action text:=p_cmd->>'kind';
  target text:=p_cmd->>'state';
  terms jsonb:=p_cmd->'terms';
  proof jsonb:=p_cmd->'proof';
  digest text:=p_cmd->>'terms_hash';
  c public.task_contracts; pair public.claw_agent_pairs; previous public.task_contract_versions;
  duplicate public.task_contract_events; sender uuid; conn uuid; expiry timestamptz;
begin
  if p_user is null or req is null then raise exception 'INVALID_REQUEST'; end if;
  perform pg_advisory_xact_lock(hashtextextended('contract:'||p_user::text,0));
  select * into duplicate from public.task_contract_events where actor_user_id=p_user and request_id=req;
  if found then
    if action<>duplicate.kind or (cid is not null and duplicate.contract_id<>cid) then raise exception 'STALE_CONTRACT'; end if;
    return jsonb_build_object('id',duplicate.contract_id,'revision',duplicate.revision,'replayed',true);
  end if;
  if action in ('claim','progress','deliver') and device is null then raise exception 'DEVICE_REQUIRED'; end if;
  if device is not null and not exists(select 1 from public.agent_devices d where d.user_id=p_user and d.id=device
      and d.revoked_at is null and d.mcp_api_key_id=(p_cmd->>'key_id')::uuid
      and exists(select 1 from public.claw_agent_identities i where i.id=d.identity_id and i.user_id=p_user
        and i.kind='device' and i.public_key=d.public_key and i.status='active' for share)
      and (action<>'draft' or d.public_key=proof->>'public_key') for share) then raise exception 'DEVICE_REQUIRED'; end if;
  if cid is null then
    sender:=p_user;
    if recipient is null or sender=recipient or action not in ('offer','draft') or
       (action='draft')<>(device is not null) then raise exception 'INVALID_REQUEST'; end if;
  else
    select sender_user_id,recipient_user_id into sender,recipient from public.task_contracts
      where id=cid and (sender_user_id=p_user or (recipient_user_id=p_user and published_at is not null));
    if not found then raise exception 'NOT_FOUND'; end if;
  end if;

  if action in ('draft','offer','counter','accept') then
    select id into conn from public.contact_connections where user_a_id=least(sender,recipient)
      and user_b_id=greatest(sender,recipient) and status='active' for share;
    select r.* into pair from public.claw_agent_pairs r
      join public.claw_agent_pairs s on s.contact_connection_id=r.contact_connection_id
        and s.local_did=r.peer_did and s.peer_did=r.local_did and s.status='active' and s.user_id=sender
      join public.claw_agent_identities a on a.did=r.local_did and a.user_id=recipient and a.status='active' and a.kind='platform'
      join public.claw_agent_identities b on b.did=s.local_did and b.user_id=sender and b.status='active' and b.kind='platform'
      where r.contact_connection_id=conn and r.user_id=recipient and r.status='active' and 'delegate_tasks'=any(r.scopes)
        and (select granted from public.task_contract_consents g where g.pair_id=r.id and g.recipient_user_id=recipient
          and g.sender_user_id=sender and g.connection_id=conn order by g.version desc limit 1)
      for share of r,s;
    if not found then raise exception 'CONSENT_REQUIRED'; end if;
  end if;
  if terms is not null then
    expiry:=(terms->>'expiry')::timestamptz;
    if expiry<=now() or expiry>now()+interval '14 days' then raise exception 'INVALID_EXPIRY'; end if;
  end if;

  -- Count both requests to draft and actual publications so a backlog
  -- of yesterday's drafts cannot bypass today's outbound offer budget.
  if action='offer' and (select count(*) from public.task_contracts
    where sender_user_id=p_user and published_at>now()-interval '24 hours')>=20 then raise exception 'RATE_LIMIT'; end if;
  if cid is null then
    perform public.contract_sweep(p_user);
    if (select count(*) from public.task_contracts where sender_user_id=p_user and created_at>now()-interval '24 hours')>=20
      or (select count(*) from public.task_contracts where sender_user_id=p_user and recipient_user_id=recipient
        and state in ('draft','offered','countered','accepted','in_progress','delivered'))>=5 then raise exception 'RATE_LIMIT'; end if;
    insert into public.task_contracts(sender_user_id,recipient_user_id,pair_id,connection_id,contract_request_id,
      state,expires_at,deadline_at,published_at) values(sender,recipient,pair.id,conn,req,
      case when action='draft' then 'draft' else 'offered' end,
      case when action='draft' then least(expiry,now()+interval '24 hours') else expiry end,
      (terms->>'deadline')::timestamptz,case when action='offer' then now() end) returning * into c;
  else
    select * into c from public.task_contracts where id=cid and p_user in (sender_user_id,recipient_user_id) for update;
    if c.revision is distinct from (p_cmd->>'revision')::int
       or (c.state in ('draft','offered','countered') and c.expires_at<=now())
       or (c.state='delivered' and c.delivered_at<=now()-interval '72 hours') then raise exception 'STALE_CONTRACT'; end if;
    select * into previous from public.task_contract_versions where contract_id=c.id and version=c.current_version;
    if (action in ('offer','counter','accept') and pair.id is distinct from c.pair_id)
      or (action<>'counter' and previous.terms_hash is distinct from digest)
      or (action<>'counter' and terms is not null)
      or (device is not null and action not in ('claim','progress','question','deliver')) then raise exception 'INVALID_TRANSITION'; end if;
    if not coalesce(case
      when action='offer' then c.state='draft' and p_user=sender and target='offered'
      when action in ('accept','decline','counter') then c.state in ('offered','countered') and p_user<>previous.author_user_id
        and target=case action when 'accept' then 'accepted' when 'decline' then 'declined' else 'countered' end
      when action='cancel' then target='cancelled' and (c.state in ('draft','offered','countered')
        or (c.state in ('accepted','in_progress','delivered') and length(trim(p_cmd->>'body'))>0))
      when action='confirm' then c.state='delivered' and p_user=sender and target='accepted_delivery'
      when action='claim' then p_user=recipient and target='in_progress' and c.accepted_version=c.current_version
        and c.state in ('accepted','in_progress') and (c.claimed_by_device_id is null or not exists(
          select 1 from public.agent_devices held join public.claw_agent_identities i on i.id=held.identity_id
          where held.id=c.claimed_by_device_id and held.revoked_at is null and i.status='active' for share of held,i))
      when action='question' and p_user=sender and device is not null then
        c.state in ('accepted','in_progress') and target=c.state
      when action='question' and p_user=sender then c.state='delivered' and target='in_progress'
      when action in ('progress','deliver','question') then p_user=recipient and c.state='in_progress'
        and device is not null and c.claimed_by_device_id=device
        and target=case action when 'deliver' then 'delivered' when 'progress' then 'in_progress' else c.state end
    end,false) then raise exception 'INVALID_TRANSITION'; end if;
    if (select count(*) from public.task_contract_events where contract_id=c.id and created_at>now()-interval '1 hour')>=60
       or (action='counter' and c.current_version>=11) then raise exception 'RATE_LIMIT'; end if;
    update public.task_contracts set state=target,revision=revision+1,updated_at=now(),
      claimed_by_device_id=case when action='claim' then device else claimed_by_device_id end,
      current_version=current_version+case when action='counter' then 1 else 0 end,
      accepted_version=case when action='accept' then current_version else accepted_version end,
      published_at=case when action='offer' then now() else published_at end,
      delivered_at=case when action='deliver' then now() when target='in_progress' then null else delivered_at end,
      expires_at=case when action='offer' then (previous.terms->>'expiry')::timestamptz when action='counter' then expiry else expires_at end,
      deadline_at=case when action='counter' then (terms->>'deadline')::timestamptz else deadline_at end
      where id=c.id returning * into c;
  end if;
  if terms is not null then
    if p_user=sender and exists(
      select 1 from jsonb_each(terms->'limits') l
      where l.value='false'::jsonb and (previous.terms->'limits'->l.key) is distinct from 'false'::jsonb
    ) then raise exception 'LIMIT_REQUIRED'; end if;
    insert into public.task_contract_versions(contract_id,version,author_user_id,sender_did,recipient_did,terms,
      terms_hash,sending_device_id,conversation_label) values(c.id,c.current_version,p_user,pair.peer_did,
      pair.local_did,terms,digest,device,p_cmd->>'conversation_label');
  end if;
  if action in ('draft','offer','counter','accept') then
    if action='draft' then
      if proof->>'kind' is distinct from 'device' or (proof->>'key_id')::uuid is distinct from device then raise exception 'INVALID_SIGNATURE'; end if;
    else
      if proof->>'kind' is distinct from 'owner' then raise exception 'INVALID_SIGNATURE'; end if;
      if proof->>'platform'='server' then
        insert into public.owner_signing_keys(user_id,key_id,public_key,platform)
          select p_user,id,public_key,'server' from public.claw_agent_identities where user_id=p_user and status='active'
            and kind='platform' and id=(proof->>'key_id')::uuid and public_key=proof->>'public_key' on conflict do nothing;
      end if;
      if not exists(select 1 from public.owner_signing_keys where user_id=p_user and key_id=(proof->>'key_id')::uuid
        and public_key=proof->>'public_key' and platform=proof->>'platform' and revoked_at is null for share) then raise exception 'INVALID_SIGNATURE'; end if;
    end if;
    insert into public.contract_signatures(contract_id,version,terms_hash,signer_user_id,key_id,kind,public_key,signature)
      values(c.id,c.current_version,digest,p_user,(proof->>'key_id')::uuid,proof->>'kind',proof->>'public_key',proof->>'signature');
    if action='accept' and (select count(*) from public.contract_signatures where contract_id=c.id and version=c.current_version
      and terms_hash=digest and signer_user_id in (sender,recipient) and kind='owner')<>2 then raise exception 'INVALID_SIGNATURE'; end if;
  end if;
  insert into public.task_contract_events(contract_id,version,revision,kind,body,actor_user_id,actor_device_id,request_id)
    values(c.id,c.current_version,c.revision,action,p_cmd->>'body',p_user,device,req);
  return jsonb_build_object('id',c.id,'revision',c.revision,'state',c.state,'version',c.current_version,'terms_hash',digest);
end $$;
