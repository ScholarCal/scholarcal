-- TCT-028..030. Execution metadata is outside signed terms. contract_read
-- includes the instant and hold via to_jsonb, never the recipient's calendar.
alter table public.task_contracts
  add column if not exists scheduled_for timestamptz,
  add column if not exists dispatch_held boolean not null default false;
alter table public.user_events add column if not exists contract_id uuid;

create table if not exists public.task_contract_dispatch (
  contract_id uuid primary key references public.task_contracts(id),
  event_id uuid unique not null references public.user_events(id) deferrable initially deferred
);
alter table public.task_contract_dispatch enable row level security;
revoke all on public.task_contract_dispatch from public, anon, authenticated, service_role;

-- Owner-only options. Other users' events are considered only on an owned
-- shared calendar. No event titles, ids or descriptions are returned.
create or replace function public.contract_schedule_options(p_user uuid,p_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare c public.task_contracts; selected jsonb;
begin
  select * into c from public.task_contracts where id=p_id and recipient_user_id=p_user
    and published_at is not null and state in ('offered','countered','accepted');
  if not found then raise exception 'NOT_FOUND'; end if;
  select jsonb_build_object('calendar_id',coalesce(e.shared_calendar_id::text,'personal'),
      'starts_at',e.start_time,'duration_minutes',ceil(extract(epoch from (e.end_time-e.start_time))/60))
    into selected from public.task_contract_dispatch d join public.user_events e on e.id=d.event_id
    where d.contract_id=c.id and e.user_id=p_user;
  return jsonb_build_object('deadline_at',c.deadline_at,'current',selected,'calendars',(
    select jsonb_agg(jsonb_build_object('id',coalesce(cal.id::text,'personal'),'name',cal.name,'busy',(
      select coalesce(jsonb_agg(jsonb_build_object('start_time',e.start_time,'end_time',e.end_time)),'[]'::jsonb)
      from public.user_events e
      where ((cal.id is null and e.shared_calendar_id is null and e.user_id=p_user)
          or e.shared_calendar_id=cal.id)
        and e.contract_id is distinct from p_id and e.end_time>now() and not e.all_day
        and (c.deadline_at is null or e.start_time<c.deadline_at)
        and e.status not in ('canceled','cancelled','completed')
    )) order by cal.name,cal.id)
    from (select null::uuid as id,'Personal' as name union all
      select id,name from public.shared_calendars where owner_id=p_user) cal
  ));
end $$;

-- A standalone edit and a signed acceptance with a calendar selection both
-- lock the contract. The latter calls the unmodified signing/consent RPC here
-- so a failed reservation rolls back the acceptance too.
create or replace function public.contract_schedule(p_user uuid,p_cmd jsonb,p_schedule jsonb) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  cid uuid:=(p_cmd->>'id')::uuid; c public.task_contracts; eid uuid;
  cal uuid:=nullif(p_schedule->>'calendar_id','personal')::uuid;
  starts timestamptz:=(p_schedule->>'starts_at')::timestamptz;
  mins int:=coalesce((p_schedule->>'duration_minutes')::int,30);
  ends timestamptz:=starts+make_interval(mins=>mins);
  response jsonb;
begin
  if p_user is null or cid is null then raise exception 'INVALID_REQUEST'; end if;
  perform pg_advisory_xact_lock(hashtextextended('contract:'||p_user::text,0));
  if p_cmd->>'kind'='accept' then
    if p_schedule is null then raise exception 'INVALID_SCHEDULE'; end if;
    response:=public.contract_write(p_user,p_cmd);
    if response->>'replayed'='true' then return response; end if;
  elsif p_cmd->>'kind' is distinct from 'schedule' then raise exception 'INVALID_REQUEST';
  end if;
  select * into c from public.task_contracts where id=cid and recipient_user_id=p_user for update;
  if not found then raise exception 'RECIPIENT_ONLY'; end if;
  if c.state<>'accepted' or (response is null and c.revision is distinct from (p_cmd->>'revision')::int)
    then raise exception 'STALE_CONTRACT'; end if;
  select event_id into eid from public.task_contract_dispatch where contract_id=cid;
  if p_schedule is null then
    -- Explicit Start now is different from deleting the block in Calendar.
    delete from public.task_contract_dispatch where contract_id=cid;
    update public.user_events set status='canceled',version=version+1,updated_at=now() where id=eid;
    update public.task_contracts set scheduled_for=null,dispatch_held=false,updated_at=now() where id=cid;
  else
    if starts is null or not isfinite(starts) or starts<=now() or mins not between 1 and 1440
      or ends>c.deadline_at or p_schedule->>'calendar_id' is null then raise exception 'INVALID_SCHEDULE'; end if;
    if cal is not null and not exists(select 1 from public.shared_calendars
      where id=cal and owner_id=p_user for share) then raise exception 'INVALID_SCHEDULE'; end if;
    if eid is null then
      eid:=gen_random_uuid();
      insert into public.task_contract_dispatch(contract_id,event_id) values(cid,eid);
      -- Keep the brief and its parties off shared calendars.
      insert into public.user_events(id,user_id,contract_id,shared_calendar_id,title,start_time,end_time,status,source)
        values(eid,p_user,cid,cal,'Agent work',starts,ends,'agent_job','contract_dispatch');
    else
      update public.user_events set start_time=starts,end_time=ends,shared_calendar_id=cal,
        version=version+1,updated_at=now() where id=eid and user_id=p_user;
      if not found then raise exception 'STALE_CONTRACT'; end if;
    end if;
    update public.task_contracts set scheduled_for=starts,dispatch_held=false,updated_at=now() where id=cid;
  end if;
  return coalesce(response,jsonb_build_object('id',cid,'revision',c.revision,'state',c.state))
    || jsonb_build_object('scheduled_for',starts);
end $$;

revoke all on function public.contract_schedule_options(uuid,uuid), public.contract_schedule(uuid,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.contract_schedule_options(uuid,uuid), public.contract_schedule(uuid,jsonb,jsonb)
  to service_role;

-- Protect the link even from direct PostgREST edits. An editable shared
-- calendar does not give its editors the right to dispatch the owner's work.
create or replace function public.contract_calendar_change() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  e public.user_events; c public.task_contracts;
begin
  if tg_op='DELETE' then e:=old; else e:=new; end if;
  if tg_op='UPDATE' and (new.contract_id is distinct from old.contract_id
    or (old.contract_id is not null and (new.id<>old.id or new.user_id<>old.user_id))) then
    raise exception 'INVALID_SCHEDULE';
  end if;
  if e.contract_id is null then return e; end if;
  if auth.uid() is not null and auth.uid()<>e.user_id then raise exception 'RECIPIENT_ONLY'; end if;

  select t.* into c from public.task_contracts t join public.task_contract_dispatch d on d.contract_id=t.id
    where t.id=e.contract_id and t.recipient_user_id=e.user_id and d.event_id=e.id for update of t;
  if not found then
    -- An explicit Start now or cancellation detaches the link before
    -- cancelling the event. A detached event cannot re-arm pickup.
    if tg_op='DELETE' or (tg_op='UPDATE' and e.status in ('canceled','cancelled')) then return e; end if;
    raise exception 'INVALID_SCHEDULE';
  end if;

  if tg_op='DELETE' or e.status in ('canceled','cancelled') then
    delete from public.task_contract_dispatch where event_id=e.id;
    if c.state='accepted' then
      update public.task_contracts set scheduled_for=null,dispatch_held=true,updated_at=now() where id=c.id;
      insert into public.notification_queue(user_id,entity_type,entity_id,channel,title,body,payload,
        scheduled_for,status,idempotency_key)
      select e.user_id,'agent_message',c.id,ch,'Contract unscheduled',
        'The calendar block was removed. Choose Start now or Schedule to resume.',
        jsonb_build_object('kind','contract_update','event','unscheduled','contract_id',c.id,
          'deep_link','scholarcal://contracts/'||c.id,'url','/dashboard?contract='||c.id),
        now(),'pending',concat('contract-unscheduled:',e.id,':',ch)
      from unnest(array['in_app','push']) ch where ch='in_app' or exists(
        select 1 from public.user_settings where user_id=e.user_id and notify_push is true)
      on conflict(idempotency_key) do nothing;
    end if;
    return e;
  end if;
  if c.state='accepted' then
    if e.status<>'agent_job' or e.all_day or e.is_recurring or e.recurrence_rule is not null
      or e.end_time<=e.start_time or e.end_time>e.start_time+interval '24 hours' or e.end_time>c.deadline_at
      or not isfinite(e.start_time) or not isfinite(e.end_time)
      or (e.shared_calendar_id is not null and not exists(select 1 from public.shared_calendars
        where id=e.shared_calendar_id and owner_id=e.user_id)) then raise exception 'INVALID_SCHEDULE'; end if;
    if (tg_op='INSERT' or e.start_time<>old.start_time or e.end_time<>old.end_time
        or e.shared_calendar_id is distinct from old.shared_calendar_id) and exists(
      select 1 from public.user_events busy where busy.id<>e.id and not busy.all_day
        and ((e.shared_calendar_id is null and busy.shared_calendar_id is null and busy.user_id=e.user_id)
          or busy.shared_calendar_id=e.shared_calendar_id)
        and busy.end_time>e.start_time and busy.start_time<e.end_time
        and busy.status not in ('canceled','cancelled','completed')
    ) then raise exception 'SCHEDULE_CONFLICT'; end if;
    if e.start_time is distinct from c.scheduled_for then
      update public.task_contracts set scheduled_for=e.start_time,dispatch_held=false,updated_at=now() where id=c.id;
    end if;
  end if;
  return e;
end $$;
revoke all on function public.contract_calendar_change() from public,anon,authenticated;
drop trigger if exists contract_calendar_change on public.user_events;
create trigger contract_calendar_change before insert or update or delete on public.user_events
  for each row execute function public.contract_calendar_change();

-- contract_write already owns the row lock. Check the live event as well
-- as its projection. A concurrent edit cannot slip past the claim.
create or replace function public.contract_dispatch_gate() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
declare eid uuid;
begin
  if new.state='in_progress' then
    if old.dispatch_held or old.deadline_at<=clock_timestamp() or old.scheduled_for>clock_timestamp()
      or (old.scheduled_for is not null and not exists(
        select 1 from public.task_contract_dispatch d join public.user_events e on e.id=d.event_id
        where d.contract_id=old.id and e.contract_id=old.id and e.user_id=old.recipient_user_id
          and e.status='agent_job' and e.start_time=old.scheduled_for and e.start_time<=clock_timestamp()
        for share of e)) then raise exception 'CONTRACT_NOT_DUE'; end if;
  elsif new.state='cancelled' then
    delete from public.task_contract_dispatch where contract_id=old.id returning event_id into eid;
    update public.user_events set status='canceled',version=version+1,updated_at=now() where id=eid;
    new.scheduled_for:=null;
    new.dispatch_held:=false;
  end if;
  return new;
end $$;
revoke all on function public.contract_dispatch_gate() from public,anon,authenticated;
drop trigger if exists contract_dispatch_gate on public.task_contracts;
create trigger contract_dispatch_gate before update of state on public.task_contracts
  for each row when (old.state='accepted' and new.state<>old.state)
  execute function public.contract_dispatch_gate();
