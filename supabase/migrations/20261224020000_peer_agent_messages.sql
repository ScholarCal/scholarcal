-- PAM-001..007. Separate queue: old companions auto-execute device_messages.
-- The authoritative grant binds both halves of the existing pair to the PC.
create table if not exists public.peer_message_settings (
  pair_id uuid primary key references public.claw_agent_pairs on delete cascade,
  other_pair uuid not null references public.claw_agent_pairs on delete cascade,
  recipient_id uuid not null references auth.users on delete cascade,
  sender_id uuid not null references auth.users on delete cascade,
  connection_id uuid not null references public.contact_connections on delete cascade,
  device_id uuid references public.agent_devices on delete cascade,
  runtime text check (runtime ~ '^ollama:[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$'),
  enabled boolean not null, blocked boolean not null, muted boolean not null,
  unique(recipient_id,sender_id),
  check(sender_id<>recipient_id and (not enabled or
    (not blocked and device_id is not null and runtime is not null)))
);

create table if not exists public.peer_agent_messages (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null, thread_id uuid not null,
  sender_id uuid not null references auth.users on delete cascade,
  recipient_id uuid not null references auth.users on delete cascade,
  pair_id uuid not null, device_id uuid not null, runtime text not null,
  body text not null check(char_length(btrim(body)) between 1 and 1500),
  reply text check(char_length(reply) between 1 and 4000),
  status text not null default 'queued' check(status in ('queued','delivered','answered','failed','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '24 hours',
  delivered_at timestamptz, answered_at timestamptz,
  unique(sender_id,message_id), check(sender_id<>recipient_id)
);
create index if not exists peer_thread_idx on public.peer_agent_messages(thread_id,created_at);
create index if not exists peer_outgoing_idx on public.peer_agent_messages(sender_id,created_at);
create index if not exists peer_inbox_idx on public.peer_agent_messages(device_id,created_at)
  where status in ('queued','delivered');

create table if not exists public.peer_message_audit (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references auth.users on delete cascade,
  pair_id uuid not null, turn_id uuid, event text not null,
  created_at timestamptz not null default now()
);
alter table public.peer_message_settings enable row level security;
alter table public.peer_agent_messages enable row level security;
alter table public.peer_message_audit enable row level security;
revoke all on public.peer_message_settings,public.peer_agent_messages,public.peer_message_audit
  from public,anon,authenticated,service_role;

create or replace function public.peer_cancel_pending() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  update public.peer_agent_messages set status='expired'
    where pair_id=old.pair_id and status in ('queued','delivered');
  return old;
end $$;
revoke all on function public.peer_cancel_pending() from public,anon,authenticated,service_role;
drop trigger if exists peer_grant_removed on public.peer_message_settings;
create trigger peer_grant_removed after delete on public.peer_message_settings
  for each row execute function public.peer_cancel_pending();

-- A removed/rebound pair or revoked contact cannot revive an old grant.
create or replace function public.peer_invalidate() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if tg_table_name='contact_connections' then
    delete from public.peer_message_settings where connection_id=old.id;
  else
    delete from public.peer_message_settings where old.id in (pair_id,other_pair);
  end if;
  return new;
end $$;
revoke all on function public.peer_invalidate() from public,anon,authenticated,service_role;
drop trigger if exists peer_contact_changed on public.contact_connections;
create trigger peer_contact_changed after update of status,user_a_id,user_b_id on public.contact_connections
  for each row when (new.status<>'active' or old.user_a_id<>new.user_a_id or old.user_b_id<>new.user_b_id)
  execute function public.peer_invalidate();
drop trigger if exists peer_pair_changed on public.claw_agent_pairs;
create trigger peer_pair_changed after update on public.claw_agent_pairs
  for each row when (new.status<>'active' or old.user_id<>new.user_id or old.local_did<>new.local_did
    or old.peer_did<>new.peer_did or old.contact_connection_id is distinct from new.contact_connection_id
    or ('messages'=any(old.scopes) and not ('messages'=any(new.scopes))))
  execute function public.peer_invalidate();

create or replace function public.peer_turn(m public.peer_agent_messages, viewer uuid)
returns jsonb language sql stable set search_path=pg_catalog,public as $$
  select (to_jsonb(m)-array['pair_id','sender_id','recipient_id','runtime','device_id','message_id'])
    || jsonb_build_object('direction',case when m.sender_id=viewer then 'sent' else 'received' end,
      'status',case when m.status in ('queued','delivered') and m.expires_at<=now() then 'expired' else m.status end)
$$;
revoke all on function public.peer_turn(public.peer_agent_messages,uuid) from public,anon,authenticated,service_role;

-- Service routes derive p_user from authentication and construct commands
-- field by field. Never accept an RPC command directly from an HTTP caller.
create or replace function public.peer_messages(p_user uuid,p_cmd jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  op text:=p_cmd->>'op'; dev uuid:=(p_cmd->>'device_id')::uuid;
  dest uuid:=(p_cmd->>'recipient_id')::uuid; tid uuid:=(p_cmd->>'thread_id')::uuid;
  mid uuid:=(p_cmd->>'message_id')::uuid; target uuid:=(p_cmd->>'pair_id')::uuid;
  allow_msg boolean:=(p_cmd->>'enabled')::boolean;
  g public.peer_message_settings; m public.peer_agent_messages;
  items jsonb; push_user uuid; msg text:=p_cmd->>'body'; addr text; matches bigint;
begin
  if p_user is null then raise exception 'NOT_AVAILABLE'; end if;
  if op='thread' then
    select jsonb_agg(public.peer_turn(t,p_user) order by t.created_at,t.id) into items
    from public.peer_agent_messages t where t.thread_id=tid and p_user in (t.sender_id,t.recipient_id)
      and t.created_at>now()-interval '30 days';
    if items is null then raise exception 'NOT_AVAILABLE'; end if;
    return jsonb_build_object('messages',items);
  end if;

  if op='settings' then
    select r.id,s.id,p_user,s.user_id,c.id,dev,p_cmd->>'runtime',allow_msg,
      (p_cmd->>'blocked')::boolean,(p_cmd->>'muted')::boolean into g
    from public.claw_agent_pairs r join public.contact_connections c on c.id=r.contact_connection_id
    join public.claw_agent_pairs s on s.contact_connection_id=c.id and s.local_did=r.peer_did and s.peer_did=r.local_did
    where r.id=target and r.user_id=p_user and r.status='active' and s.status='active' and c.status='active'
      and c.user_a_id=least(p_user,s.user_id) and c.user_b_id=greatest(p_user,s.user_id)
    for update of r for share of c,s;
    if not found then raise exception 'NOT_AVAILABLE'; end if;
    if allow_msg and not exists(select from public.agent_devices d where d.user_id=p_user and d.id=dev
        and d.revoked_at is null and d.runtimes ? g.runtime for share) then raise exception 'NOT_AVAILABLE'; end if;
    update public.claw_agent_pairs set scopes=case when allow_msg then array_append(array_remove(scopes,'messages'),'messages')
      else array_remove(scopes,'messages') end where id=target;
    update public.peer_agent_messages set status='expired' where recipient_id=p_user and sender_id=g.sender_id
      and status in ('queued','delivered') and (not allow_msg or device_id<>dev or runtime<>g.runtime or pair_id<>target);
    insert into public.peer_message_settings select g.*
      on conflict(recipient_id,sender_id) do update set pair_id=excluded.pair_id,other_pair=excluded.other_pair,
        connection_id=excluded.connection_id,device_id=excluded.device_id,runtime=excluded.runtime,
        enabled=excluded.enabled,blocked=excluded.blocked,muted=excluded.muted;
    insert into public.peer_message_audit(actor,pair_id,event) values(p_user,target,
      case when g.blocked then 'blocked' when not g.enabled then 'disabled' when g.muted then 'muted' else 'enabled' end);
    return jsonb_build_object('enabled',g.enabled,'blocked',g.blocked,'muted',g.muted);
  end if;

  -- Lock grants and device records for each transition. Recheck the active
  -- connection, reciprocal DIDs, scope and current machine identity together.
  if op='resolve' then
    -- Return only to the service. No account lookup outside saved contacts.
    select count(*),min(lower(email)) into matches,addr from public.contacts
      where user_id=p_user and case when strpos(p_cmd->>'contact','@')>0
        then lower(email)=lower(p_cmd->>'contact') else lower(name)=lower(p_cmd->>'contact') end;
    if matches>1 then raise exception 'AMBIGUOUS'; end if;
    select id into dest from auth.users where lower(email)=addr;
  elsif op='send' then
    perform pg_advisory_xact_lock(hashtextextended('peer:'||p_user::text,0));
  elsif op not in ('collect','answer') or dev is null then
    raise exception 'NOT_AVAILABLE';
  end if;
  items:='[]';
  for g in
    select x.* from public.peer_message_settings x
    join public.contact_connections c on c.id=x.connection_id and c.status='active'
      and c.user_a_id=least(x.recipient_id,x.sender_id) and c.user_b_id=greatest(x.recipient_id,x.sender_id)
    join public.claw_agent_pairs r on r.id=x.pair_id and r.user_id=x.recipient_id and r.contact_connection_id=c.id
      and r.status='active' and 'messages'=any(r.scopes)
    join public.claw_agent_pairs s on s.id=x.other_pair and s.user_id=x.sender_id and s.contact_connection_id=c.id
      and s.status='active' and s.local_did=r.peer_did and s.peer_did=r.local_did
    join public.agent_devices d on d.id=x.device_id and d.user_id=x.recipient_id
      and d.revoked_at is null and d.runtimes ? x.runtime
    join public.claw_agent_identities i on i.id=d.identity_id and i.user_id=d.user_id and i.did=d.did
      and i.public_key=d.public_key and i.status='active' and i.kind='device'
    where x.enabled and not x.blocked and
      ((op in ('send','resolve') and x.sender_id=p_user and x.recipient_id=dest)
       or (op in ('collect','answer') and x.recipient_id=p_user and x.device_id=dev))
    for share of x,c,r,s,d,i
  loop
    if op='resolve' then
      return jsonb_build_object('recipient_id',dest,'email',addr,'pair_id',g.other_pair);
    elsif op='send' then
      select * into m from public.peer_agent_messages where sender_id=p_user and message_id=mid;
      if found then
        if m.body is distinct from msg or m.recipient_id<>dest or (tid is not null and m.thread_id<>tid)
          then raise exception 'CONFLICT'; end if;
        return jsonb_build_object('message',public.peer_turn(m,p_user),'created',false);
      end if;
      if tid is not null and not exists(select from public.peer_agent_messages
        where thread_id=tid and sender_id=p_user and recipient_id=dest and pair_id=g.pair_id
          and created_at>now()-interval '30 days') then raise exception 'NOT_AVAILABLE'; end if;
      if (p_cmd->>'agent')::boolean then
        select lower(email) into addr from auth.users where id=dest for share;
        if not exists(select from public.agent_approvals a where a.user_id=p_user
          and a.request_id=mid and a.status='approved' and a.expires_at>now()
          and a.action='Send a message to a connected agent'
          and a.detail='To: '||addr||E'\nPair: '||g.other_pair::text||E'\nThread: '||coalesce(tid::text,'new')||E'\nMessage: '||msg
          for share) then raise exception 'APPROVAL_REQUIRED'; end if;
      end if;
      if (select count(*) from public.peer_agent_messages where sender_id=p_user
          and created_at>now()-interval '1 hour')>=30 or
         (select count(*) from public.peer_agent_messages where sender_id=p_user and recipient_id=dest
          and created_at>now()-interval '1 hour')>=10 then raise exception 'RATE_LIMIT'; end if;
      insert into public.peer_agent_messages(message_id,thread_id,sender_id,recipient_id,pair_id,device_id,runtime,body)
        values(mid,coalesce(tid,gen_random_uuid()),p_user,dest,g.pair_id,g.device_id,g.runtime,msg)
        returning * into m;
      if not g.muted then push_user:=dest; end if;
    elsif op='collect' then
      for m in select * from public.peer_agent_messages where recipient_id=p_user and sender_id=g.sender_id
          and device_id=dev and runtime=g.runtime and pair_id=g.pair_id and expires_at>now()
          and status in ('queued','delivered') order by created_at limit 20 for update
      loop
        if m.status='queued' then
          update public.peer_agent_messages set status='delivered',delivered_at=now() where id=m.id returning * into m;
          insert into public.peer_message_audit(actor,pair_id,turn_id,event) values(p_user,g.pair_id,m.id,'delivered');
        end if;
        items:=items||jsonb_build_array(public.peer_turn(m,p_user)||jsonb_build_object('runtime',g.runtime));
      end loop;
      continue;
    else
      update public.peer_agent_messages set
        status=case when (p_cmd->>'failed')::boolean then 'failed' else 'answered' end,
        reply=case when (p_cmd->>'failed')::boolean then 'No answer available.' else p_cmd->>'reply' end,
        answered_at=now()
      where id=(p_cmd->>'id')::uuid and recipient_id=p_user and device_id=dev and pair_id=g.pair_id
        and sender_id=g.sender_id and runtime=g.runtime and status='delivered' and expires_at>now()
      returning * into m;
      if not found then continue; end if;
      push_user:=m.sender_id;
    end if;
    insert into public.peer_message_audit(actor,pair_id,turn_id,event) values(p_user,g.pair_id,m.id,m.status);
    if push_user is not null then
      insert into public.notification_queue(user_id,entity_type,entity_id,channel,title,body,payload,
        scheduled_for,next_attempt_at,status,idempotency_key)
      values(push_user,'agent_message',m.id,'push','Agent messages',
        case when op='send' then 'A contact sent your agent a message.' else 'Your agent thread has an update.' end,
        jsonb_build_object('kind','peer_message','thread_id',m.thread_id,'deep_link','scholarcal://peer-messages/'||m.thread_id),
        now(),now(),'pending','peer:'||m.id||':'||m.status)
      on conflict(idempotency_key) do nothing;
    end if;
    return jsonb_build_object('message',public.peer_turn(m,p_user),'created',op='send');
  end loop;
  if op='collect' then return jsonb_build_object('inbox',items); end if;
  raise exception 'NOT_AVAILABLE';
end $$;
revoke all on function public.peer_messages(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.peer_messages(uuid,jsonb) to service_role;

-- Schedule daily with the operator's retention worker.
create or replace function public.peer_message_cleanup() returns void
language sql security definer set search_path=pg_catalog,public as $$
  delete from public.peer_agent_messages where created_at<=now()-interval '30 days';
  delete from public.peer_message_audit where created_at<=now()-interval '30 days';
$$;
revoke all on function public.peer_message_cleanup() from public,anon,authenticated;
grant execute on function public.peer_message_cleanup() to service_role;
