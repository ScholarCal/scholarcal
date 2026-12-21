-- TCT-001..007,011,015,016,018..020. New contract data is accessible only
-- through the service RPCs below. No wallet operations or client policies.
alter table public.claw_agent_pairs add column if not exists scopes text[] not null default '{}';

create table if not exists public.task_contract_consents (
  pair_id uuid not null, connection_id uuid not null, recipient_user_id uuid not null,
  sender_user_id uuid not null, version int not null, granted boolean not null,
  request_id uuid not null, created_at timestamptz not null default now(),
  primary key(pair_id, version), unique(recipient_user_id, request_id)
);
create table if not exists public.task_contracts (
  id uuid primary key default gen_random_uuid(), thread_id uuid not null unique default gen_random_uuid(),
  sender_user_id uuid not null, recipient_user_id uuid not null,
  pair_id uuid references public.claw_agent_pairs(id) on delete set null,
  connection_id uuid not null, contract_request_id uuid not null,
  state text not null check(state in ('draft','offered','countered','accepted','in_progress','delivered',
    'accepted_delivery','cancelled','expired','declined')),
  current_version int not null default 1 check(current_version between 1 and 11),
  revision int not null default 1, accepted_version int, claimed_by_device_id uuid,
  expires_at timestamptz not null, deadline_at timestamptz, delivered_at timestamptz,
  published_at timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique(sender_user_id, contract_request_id), check(sender_user_id <> recipient_user_id)
);
create index if not exists task_contracts_sent on public.task_contracts(sender_user_id,created_at);
create index if not exists task_contracts_received on public.task_contracts(recipient_user_id,created_at);
create index if not exists task_contracts_connection on public.task_contracts(connection_id,state);
create index if not exists task_contracts_due on public.task_contracts(expires_at) where state in ('draft','offered','countered');
create index if not exists task_contracts_delivery on public.task_contracts(delivered_at) where state='delivered';

create table if not exists public.task_contract_versions (
  contract_id uuid not null references public.task_contracts(id), version int not null,
  author_user_id uuid not null, sender_did text not null, recipient_did text not null,
  terms jsonb not null, terms_hash text not null check(terms_hash ~ '^[0-9a-f]{64}$'),
  reward_credits bigint generated always as ((terms->>'reward_credits')::bigint) stored check(reward_credits >= 0),
  sending_device_id uuid, conversation_label text, created_at timestamptz not null default now(),
  primary key(contract_id,version), unique(contract_id,version,terms_hash),
  check(terms ?& array['task','deliverable','return_method','limits','expiry','deadline','reply','reward_credits']
    and char_length(terms->>'task') between 1 and 4000 and char_length(terms->>'deliverable') between 1 and 4000
    and coalesce(char_length(terms->>'reply'),0)<=1000 and terms->>'return_method' in ('link','report_text')
    and (terms->'limits') ?& array['no_spending','no_sending_mail','no_deleting','ask_before_out_of_scope'])
);
create table if not exists public.owner_signing_keys (
  user_id uuid not null, key_id uuid not null, public_key text not null,
  platform text not null check(platform in ('server','iphone')), created_at timestamptz not null default now(),
  revoked_at timestamptz, primary key(user_id,key_id)
);
create table if not exists public.contract_signatures (
  contract_id uuid not null, version int not null, terms_hash text not null,
  signer_user_id uuid not null, key_id uuid not null, kind text not null check(kind in ('owner','device')),
  public_key text not null, signature text not null, signed_at timestamptz not null default now(),
  primary key(contract_id,version,signer_user_id,kind),
  foreign key(contract_id,version,terms_hash) references public.task_contract_versions(contract_id,version,terms_hash)
);
create table if not exists public.task_contract_events (
  contract_id uuid not null, version int not null, revision int not null,
  kind text not null check(kind in ('draft','offer','counter','accept','decline','progress','question','deliver',
    'cancel','confirm','auto_confirm','expire','revocation')),
  body text check(char_length(body)<=4000), actor_user_id uuid, actor_device_id uuid, request_id uuid,
  created_at timestamptz not null default now(), primary key(contract_id,revision), unique(actor_user_id,request_id),
  foreign key(contract_id,version) references public.task_contract_versions(contract_id,version)
);
create index if not exists task_contract_events_time on public.task_contract_events(contract_id,created_at);

create or replace function public.contract_immutable() returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'Immutable contract record' using errcode='23514';
end $$;

do $$
declare t text;
begin
  foreach t in array array['task_contract_consents','task_contract_versions','contract_signatures',
    'task_contract_events','task_contracts','owner_signing_keys'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role',t);
    if t not in ('task_contracts','owner_signing_keys') then
      execute format('drop trigger if exists contract_immutable on public.%I',t);
      execute format('create trigger contract_immutable before update or delete on public.%I for each row execute function public.contract_immutable()',t);
    end if;
  end loop;
end $$;

-- Locking the row makes lazy expiry, cron and the owner's tap mutually exclusive.
create or replace function public.contract_sweep(p_user uuid default null) returns void
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  with changed as (
    update public.task_contracts c set state=case when state='delivered' then 'accepted_delivery' else 'expired' end,
      updated_at=now(),revision=revision+1
    where (p_user is null or p_user in (sender_user_id,recipient_user_id))
      and ((state in ('draft','offered','countered') and expires_at<=now())
        or (state='delivered' and delivered_at<=now()-interval '72 hours'))
    returning *
  )
  insert into public.task_contract_events(contract_id,version,revision,kind)
    select id,current_version,revision,case when state='expired' then 'expire' else 'auto_confirm' end from changed;
end $$;

-- Only an actual consent RPC can add delegation. Existing pair RLS permits
-- owner updates, so never treat an array written by a client as consent.
create or replace function public.contract_pair_guard() returns trigger
language plpgsql set search_path=pg_catalog,public as $$
begin
  if tg_op='UPDATE' and (new.status<>'active' or new.contact_connection_id is distinct from old.contact_connection_id
      or new.local_did<>old.local_did or new.peer_did<>old.peer_did or new.user_id<>old.user_id) then
    new.scopes:=array_remove(new.scopes,'delegate_tasks');
  end if;
  if array_position(new.scopes,'delegate_tasks') is not null and (tg_op='INSERT' or array_position(old.scopes,'delegate_tasks') is null)
      and current_user not in ('postgres','supabase_admin') then raise exception 'CONSENT_REQUIRED'; end if;
  return new;
end $$;
drop trigger if exists contract_pair_guard on public.claw_agent_pairs;
create trigger contract_pair_guard before insert or update on public.claw_agent_pairs
  for each row execute function public.contract_pair_guard();

create or replace function public.contract_revoke() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare connection uuid; affected_pair uuid;
begin
  if tg_table_name='contact_connections' then
    if tg_op='UPDATE' and new.status='active' then return new; end if;
    connection:=old.id;
    update public.claw_agent_pairs set scopes=array_remove(scopes,'delegate_tasks')
      where contact_connection_id=connection and 'delegate_tasks'=any(scopes);
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  -- Losing the reciprocal pair also ends the grant. Clearing just a
  -- delegation flag is directional and does not affect the reverse grant.
  if tg_op='DELETE' or (old.status='active' and (new.status<>'active'
      or new.contact_connection_id is distinct from old.contact_connection_id
      or new.local_did<>old.local_did or new.peer_did<>old.peer_did)) then
    update public.claw_agent_pairs set scopes=array_remove(scopes,'delegate_tasks')
      where contact_connection_id=old.contact_connection_id and id<>old.id
        and local_did=old.peer_did and peer_did=old.local_did and 'delegate_tasks'=any(scopes);
  end if;
  if array_position(old.scopes,'delegate_tasks') is null or
      (tg_op='UPDATE' and array_position(new.scopes,'delegate_tasks') is not null) then return old; end if;
  affected_pair:=old.id;
  -- Revoked offers stop immediately. Both parties see the durable event on
  -- accepted work, which continues. Private drafts stay private.
  with changed as (
    update public.task_contracts set state=case when accepted_version is null then 'cancelled' else state end,
      updated_at=now(),revision=revision+1 where pair_id=affected_pair
      and state in ('draft','offered','countered','accepted','in_progress','delivered') returning *
  )
  insert into public.task_contract_events(contract_id,version,revision,kind,body)
    select id,current_version,revision,case when state='cancelled' then 'cancel' else 'revocation' end,
      'Delegation permission removed.' from changed;
  return old;
end $$;
drop trigger if exists contract_contact_revoke on public.contact_connections;
create trigger contract_contact_revoke before update of status or delete on public.contact_connections
  for each row execute function public.contract_revoke();
drop trigger if exists contract_pair_revoke on public.claw_agent_pairs;
create trigger contract_pair_revoke after update on public.claw_agent_pairs
  for each row execute function public.contract_revoke();
drop trigger if exists contract_pair_delete on public.claw_agent_pairs;
create trigger contract_pair_delete before delete on public.claw_agent_pairs
  for each row execute function public.contract_revoke();

create or replace function public.contract_scope(p_user uuid,p_pair uuid,p_granted boolean,p_request uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare pair public.claw_agent_pairs; peer uuid; consent public.task_contract_consents;
begin
  select * into pair from public.claw_agent_pairs where user_id=p_user and id=p_pair for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  select * into consent from public.task_contract_consents where recipient_user_id=p_user and request_id=p_request;
  if found then
    if consent.pair_id<>p_pair or consent.granted<>p_granted then raise exception 'STALE_CONTRACT'; end if;
    return to_jsonb(consent);
  end if;
  select case when user_a_id=p_user then user_b_id else user_a_id end into peer
    from public.contact_connections where id=pair.contact_connection_id and status='active'
      and p_user in (user_a_id,user_b_id);
  if peer is null or pair.status<>'active' or not exists(
    select 1 from public.claw_agent_pairs other where other.user_id=peer and other.status='active'
    and other.contact_connection_id=pair.contact_connection_id and other.local_did=pair.peer_did and other.peer_did=pair.local_did
  ) then raise exception 'CONSENT_REQUIRED'; end if;
  insert into public.task_contract_consents(pair_id,connection_id,recipient_user_id,sender_user_id,version,granted,request_id)
    select p_pair,pair.contact_connection_id,p_user,peer,coalesce(max(version),0)+1,p_granted,p_request
      from public.task_contract_consents where pair_id=p_pair returning * into consent;
  update public.claw_agent_pairs set scopes=case when p_granted then array_append(array_remove(scopes,'delegate_tasks'),'delegate_tasks')
    else array_remove(scopes,'delegate_tasks') end where id=p_pair and user_id=p_user;
  return to_jsonb(consent);
end $$;

-- The key never leaves the trusted server. The public half is snapshotted
-- on each signature so records survive subsequent key rotation.
create or replace function public.contract_signing_key(p_user uuid,p_key uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if p_key is not null then
    return (select to_jsonb(k) from public.owner_signing_keys k where user_id=p_user and key_id=p_key
      and platform='iphone' and revoked_at is null);
  end if;
  return (select jsonb_build_object('key_id',a.id,'public_key',a.public_key,'private_key',s.private_key,'platform','server')
    from public.claw_agent_identities a join public.claw_agent_secrets s on s.identity_id=a.id
    where a.user_id=p_user and a.kind='platform' and a.status='active'
    order by a.created_at limit 1);
end $$;

create or replace function public.contract_read(p_user uuid,p_id uuid default null,p_role text default null,
  p_state text default null,p_request uuid default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.task_contracts;
begin
  if p_user is null then raise exception 'NOT_FOUND'; end if;
  perform public.contract_sweep(p_user);
  if p_request is not null then
    select contract_id into p_id from public.task_contract_events where actor_user_id=p_user and request_id=p_request;
    if not found then return null; end if;
  end if;
  if p_id is null then
    return jsonb_build_object('contracts',coalesce((select jsonb_agg(to_jsonb(t) || jsonb_build_object('terms',v.terms)
      order by t.updated_at desc) from public.task_contracts t
      join public.task_contract_versions v on v.contract_id=t.id and v.version=t.current_version
      where ((sender_user_id=p_user and (p_role is null or p_role='sent'))
        or (recipient_user_id=p_user and published_at is not null and (p_role is null or p_role='received')))
        and (p_state is null or state=p_state)), '[]'::jsonb));
  end if;
  select * into c from public.task_contracts where id=p_id and
    (sender_user_id=p_user or (recipient_user_id=p_user and published_at is not null)) for share;
  if not found then raise exception 'NOT_FOUND'; end if;
  return to_jsonb(c) || jsonb_build_object(
    'versions',(select jsonb_agg(to_jsonb(v) order by version) from public.task_contract_versions v where contract_id=c.id),
    'signatures',(select jsonb_agg(to_jsonb(s) order by version,signed_at) from public.contract_signatures s where contract_id=c.id),
    'events',(select jsonb_agg(to_jsonb(e) order by revision) from public.task_contract_events e where contract_id=c.id));
end $$;

-- Commands are validated and signed by lib/contracts. The RPC rechecks the
-- actor, scope, revision and caps under locks and commits the entire change.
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
  if device is not null and not exists(select 1 from public.agent_devices d where d.user_id=p_user and d.id=device
      and d.revoked_at is null and d.mcp_api_key_id=(p_cmd->>'key_id')::uuid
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
      or (device is not null and action not in ('progress','question','deliver')) then raise exception 'INVALID_TRANSITION'; end if;
    if not coalesce(case
      when action='offer' then c.state='draft' and p_user=sender and target='offered'
      when action in ('accept','decline','counter') then c.state in ('offered','countered') and p_user<>previous.author_user_id
        and target=case action when 'accept' then 'accepted' when 'decline' then 'declined' else 'countered' end
      when action='cancel' then target='cancelled' and (c.state in ('draft','offered','countered')
        or (c.state in ('accepted','in_progress','delivered') and length(trim(p_cmd->>'body'))>0))
      when action='confirm' then c.state='delivered' and p_user=sender and target='accepted_delivery'
      when action='question' and p_user=sender then c.state='delivered' and target='in_progress'
      when action in ('progress','deliver','question') then p_user=recipient and c.state in ('accepted','in_progress')
        and target=case action when 'deliver' then 'delivered' when 'progress' then 'in_progress' else c.state end
    end,false) then raise exception 'INVALID_TRANSITION'; end if;
    if (select count(*) from public.task_contract_events where contract_id=c.id and created_at>now()-interval '1 hour')>=60
       or (action='counter' and c.current_version>=11) then raise exception 'RATE_LIMIT'; end if;
    update public.task_contracts set state=target,revision=revision+1,updated_at=now(),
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

do $$
declare fn regprocedure;
begin
  foreach fn in array array['public.contract_immutable()'::regprocedure,'public.contract_sweep(uuid)'::regprocedure,
    'public.contract_pair_guard()'::regprocedure,'public.contract_revoke()'::regprocedure,
    'public.contract_scope(uuid,uuid,boolean,uuid)'::regprocedure,'public.contract_signing_key(uuid,uuid)'::regprocedure,
    'public.contract_read(uuid,uuid,text,text,uuid)'::regprocedure,'public.contract_write(uuid,jsonb)'::regprocedure] loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role',fn);
    execute format('grant execute on function %s to service_role',fn);
  end loop;
  if to_regclass('cron.job') is not null then
    perform cron.schedule('task-contract-expiry','* * * * *','select public.contract_sweep()');
  end if;
end $$;
