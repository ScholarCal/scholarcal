-- TKT-001..003. Browser clients never receive worker notes or storage credentials.
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('SC-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,6))),
  kind text not null check(kind in ('question','bug','suggestion','account')),
  status text not null default 'open' check(status in ('open','in_progress','waiting_on_user','resolved','closed')),
  priority text not null default 'normal' check(priority in ('low','normal','high','urgent')),
  source text not null check(source in ('site_chat','app','phone','api')),
  user_id uuid references auth.users(id) on delete cascade,
  visitor_hash text,
  conversation_id uuid,
  email text,
  subject text not null,
  assignee text,
  github_url text,
  diagnostics jsonb,
  triage jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(user_id,visitor_hash)=1)
);
create index if not exists support_user on public.support_tickets(user_id,updated_at desc);
create index if not exists support_visitor on public.support_tickets(visitor_hash,updated_at desc);
create index if not exists support_queue on public.support_tickets(status,updated_at desc);
create table if not exists public.support_ticket_messages (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.support_tickets on delete cascade,
  author text not null check(author in ('visitor','user','agent','system')),
  body text not null check(length(body) between 1 and 8000),
  attachment text,
  created_at timestamptz not null default now()
);
create index if not exists support_thread on public.support_ticket_messages(ticket_id,created_at);
create table if not exists public.support_limits (
  actor text primary key, hits timestamptz[] not null default '{}'
);
alter table public.support_tickets enable row level security;
alter table public.support_ticket_messages enable row level security;
alter table public.support_limits enable row level security;
revoke all on public.support_tickets,public.support_ticket_messages,public.support_limits from public,anon,authenticated;
grant select(id,ref,kind,status,subject,created_at,updated_at) on public.support_tickets to authenticated;
grant select on public.support_ticket_messages to authenticated;
grant all on public.support_tickets,public.support_ticket_messages,public.support_limits to service_role;
drop policy if exists ticket_owner on public.support_tickets;
create policy ticket_owner on public.support_tickets for select to authenticated using(user_id = auth.uid());
drop policy if exists thread_owner on public.support_ticket_messages;
create policy thread_owner on public.support_ticket_messages for select to authenticated using(
  exists(select 1 from public.support_tickets t where t.id=ticket_id)
);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('support-screens','support-screens',false,2097152,array['image/png','image/jpeg'])
on conflict(id) do nothing;

-- Serialize only this actor. Retain at most 80 timestamps, including across instances.
create or replace function public.support_admit(p_actor text) returns boolean
language plpgsql set search_path = public as $$
declare recent timestamptz[];
begin
  insert into support_limits(actor) values(p_actor) on conflict do nothing;
  select hits into recent from support_limits where actor=p_actor for update;
  recent := array(select h from unnest(recent) h where h > now()-interval '1 day');
  if cardinality(recent)>=80 or (select count(*) from unnest(recent) h where h>now()-interval '1 minute')>=8 then
    return false;
  end if;
  update support_limits set hits=array_append(recent,now()) where actor=p_actor;
  return true;
end $$;

-- Create ticket + initial message, or lock an existing ticket before replying.
-- All changes including the in-app notification commit together.
create or replace function public.support_post(p_ticket jsonb,p_ref text,p_author text,p_body text,p_attachment text)
returns text language plpgsql set search_path = public as $$
declare t support_tickets; mid uuid;
begin
  if p_ref is null then
    insert into support_tickets(kind,source,user_id,visitor_hash,conversation_id,email,subject,diagnostics)
      values(p_ticket->>'kind',p_ticket->>'source',(p_ticket->>'user_id')::uuid,p_ticket->>'visitor_hash',
        (p_ticket->>'conversation_id')::uuid,p_ticket->>'email',p_ticket->>'subject',p_ticket->'diagnostics')
      returning * into t;
  else
    select * into t from support_tickets where ref=p_ref for update;
    if t.id is null or t.status='closed' or (p_author <> 'agent' and not coalesce(
      t.user_id::text=p_ticket->>'user_id' or t.visitor_hash=p_ticket->>'visitor_hash',false)) then
      return null;
    end if;
    update support_tickets set updated_at=now(),
      status=case when p_author='agent' then 'waiting_on_user' else 'open' end where id=t.id;
  end if;
  insert into support_ticket_messages(ticket_id,author,body,attachment)
    values(t.id,p_author,p_body,p_attachment) returning id into mid;
  if p_author='agent' and t.user_id is not null then
    insert into notification_queue(id,user_id,entity_type,entity_id,channel,title,body,payload,
      scheduled_for,status,attempts,sent_at,idempotency_key,created_at,updated_at,next_attempt_at)
    values(gen_random_uuid(),t.user_id,'agent_message',mid,'in_app','ScholarCal support',
      'An agent replied to '||t.ref,jsonb_build_object('url','/help?ticket='||t.ref||'#feedback'),
      now(),'sent',0,now(),'support:'||mid,now(),now(),now());
  end if;
  return t.ref;
end $$;
revoke all on function public.support_post(jsonb,text,text,text,text),public.support_admit(text) from public,anon,authenticated;
grant execute on function public.support_post(jsonb,text,text,text,text),public.support_admit(text) to service_role;
