-- HWD-001..008. Hardware credentials never grant a Supabase session.
begin;

create table if not exists public.hardware_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 100),
  kind text not null default 'esp32' check (kind = 'esp32'),
  capabilities text[] not null check (cardinality(capabilities) > 0 and capabilities <@ array['light','speaker']),
  hardware_id text,
  token_hash text unique,
  pairing_code_hash text unique,
  pairing_expires_at timestamptz,
  last_seen_at timestamptz,
  firmware text,
  last_state jsonb,
  revoked_at timestamptz,
  unique (user_id, id)
);

create table if not exists public.hardware_event_actions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  device_id uuid not null,
  foreign key (user_id, device_id) references public.hardware_devices(user_id,id) on delete cascade,
  event_id uuid not null references public.user_events(id) on delete cascade,
  action text not null check (action in ('light.set','light.blink','speaker.tone','speaker.chime')),
  params jsonb not null,
  offset_minutes integer not null default 0 check (offset_minutes between -1440 and 1440)
);
create index if not exists hardware_bindings_event on public.hardware_event_actions(event_id, user_id);

create table if not exists public.hardware_commands (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  device_id uuid not null,
  foreign key (user_id, device_id) references public.hardware_devices(user_id,id) on delete cascade,
  action text not null check (action in ('light.set','light.blink','speaker.tone','speaker.chime')),
  params jsonb not null,
  source text not null check (source in ('app','connected_agent','calendar')),
  event_id uuid references public.user_events(id) on delete set null,
  -- Retain the binding id for history after detach.
  event_action_id uuid,
  run_at timestamptz not null,
  expires_at timestamptz not null,
  status text not null default 'queued'
    check (status in ('queued','delivered','done','failed','expired','cancelled')),
  result jsonb,
  idempotency_key text not null,
  unique(user_id, idempotency_key)
);
create index if not exists hardware_due on public.hardware_commands(device_id, run_at) where status='queued';
create index if not exists hardware_event_queue on public.hardware_commands(event_id, event_action_id);
create index if not exists hardware_binding_queue on public.hardware_commands(event_action_id) where status='queued';

-- Sliding windows shared by all server instances. No client access.
create table if not exists public.hardware_attempts (
  bucket text not null,
  attempted_at timestamptz not null default now()
);
create index if not exists hardware_window on public.hardware_attempts(bucket, attempted_at);
create index if not exists hardware_cleanup on public.hardware_attempts(attempted_at);
alter table public.hardware_attempts enable row level security;
revoke all on public.hardware_attempts from public, anon, authenticated;
grant all on public.hardware_attempts to service_role;

do $$
declare t text;
begin
  foreach t in array array['hardware_devices','hardware_commands','hardware_event_actions'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant all on public.%I to service_role',t);
    execute format('drop policy if exists hardware_owner on public.%I',t);
    execute format('create policy hardware_owner on public.%I for select to authenticated using (user_id = auth.uid())',t);
  end loop;
end $$;
grant select (id,user_id,name,kind,capabilities,hardware_id,last_seen_at,firmware,last_state,revoked_at)
  on public.hardware_devices to authenticated;
grant select on public.hardware_event_actions, public.hardware_commands to authenticated;

create or replace function public.hardware_claim(
  p_code text, p_token text, p_ip text, p_hardware_id text, p_firmware text, p_capabilities text[]
) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  board uuid;
  ip_bucket text := 'claim:' || p_ip;
begin
  perform pg_advisory_xact_lock(hashtextextended(ip_bucket,0));
  delete from hardware_attempts where attempted_at <= now() - interval '10 minutes';
  if (select count(*) from hardware_attempts where bucket=ip_bucket) >= 5 then
    return '{"code":"RATE_LIMITED"}';
  end if;
  update hardware_devices set token_hash=p_token, pairing_code_hash=null, pairing_expires_at=null,
    hardware_id=p_hardware_id, firmware=p_firmware
  where pairing_code_hash=p_code and pairing_expires_at>now() and revoked_at is null
    and token_hash is null and capabilities <@ p_capabilities
  returning id into board;
  if not found then
    insert into hardware_attempts(bucket) values(ip_bucket);
    return '{"code":"INVALID_PAIRING"}';
  end if;
  return jsonb_build_object('device_id',board);
end $$;

create or replace function public.hardware_poll(p_token text)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  board hardware_devices%rowtype;
  batch jsonb;
begin
  select * into board from hardware_devices where token_hash=p_token and revoked_at is null for update;
  if not found then return '{"code":"UNAUTHORIZED"}'; end if;
  if board.last_seen_at > now() - interval '1 second' then return '{"code":"RATE_LIMITED"}'; end if;
  update hardware_devices set last_seen_at=now() where id=board.id;
  update hardware_commands set status='expired'
    where device_id=board.id and status='queued' and expires_at<=now();
  with due as (
    select id from hardware_commands
    where device_id=board.id and status='queued' and run_at<=now() and expires_at>now()
    order by run_at,id limit 5 for update
  ), sent as (
    update hardware_commands c set status='delivered' from due where c.id=due.id
    returning c.id,c.action,c.params,c.run_at
  )
  select jsonb_agg(jsonb_build_object('id',id,'action',action,'params',params) order by run_at,id)
    into batch from sent;
  return jsonb_build_object('server_time',now(),'poll_after_ms',3000,'commands',coalesce(batch,'[]'::jsonb));
end $$;

create or replace function public.hardware_result(p_token text, p_id uuid, p_result jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare board uuid;
begin
  select id into board from hardware_devices where token_hash=p_token and revoked_at is null for update;
  if not found then return '{"code":"UNAUTHORIZED"}'; end if;
  update hardware_commands set status=p_result->>'status',result=p_result
    where id=p_id and device_id=board and status='delivered' and p_result->>'status' in ('done','failed');
  if not found then return '{"code":"NOT_FOUND"}'; end if;
  if p_result ? 'state' then
    update hardware_devices set last_state=p_result->'state' where id=board;
  end if;
  return '{"ok":true}';
end $$;

-- Reconcile the materialized occurrences used by syncEventReminderQueue.
-- One stable key per binding and occurrence. Never replay a delivered effect.
create or replace function public.hardware_schedule(p_binding uuid, p_occurrence uuid default null)
returns void language plpgsql set search_path = public, pg_temp as $$
declare
  binding hardware_event_actions%rowtype;
  occurrence record;
  scheduled timestamptz;
begin
  select a.* into binding from hardware_event_actions a
    join hardware_devices d on d.id=a.device_id and d.user_id=a.user_id
    where a.id=p_binding and d.revoked_at is null for share of a,d;
  if not found then return; end if;
  for occurrence in
    select e.id,e.start_time,e.status,root.status as root_status
    from user_events root join user_events e on e.id=root.id or e.parent_event_id=root.id
    where root.id=binding.event_id and root.user_id=binding.user_id and e.user_id=binding.user_id
      and (p_occurrence is null or e.id=p_occurrence)
  loop
    scheduled := occurrence.start_time + make_interval(mins=>binding.offset_minutes);
    if occurrence.status in ('canceled','completed') or occurrence.root_status='canceled' or scheduled<=now() then
      update hardware_commands set status='cancelled'
        where event_action_id=binding.id and event_id=occurrence.id and status='queued';
    else
      insert into hardware_commands(user_id,device_id,action,params,source,event_id,event_action_id,
                                    run_at,expires_at,idempotency_key)
        values(binding.user_id,binding.device_id,binding.action,binding.params,'calendar',occurrence.id,
               binding.id,scheduled,scheduled+interval '10 minutes','calendar:'||binding.id||':'||occurrence.id)
        on conflict(user_id,idempotency_key) do update
          set run_at=excluded.run_at,expires_at=excluded.expires_at,status='queued'
          where hardware_commands.status in ('queued','cancelled','expired');
    end if;
  end loop;
end $$;

-- Trigger executes for both service and session writes. Only a pre-authorized
-- binding for this event owner can supply the target, action or parameters.
create or replace function public.hardware_event_changed()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare a record;
begin
  if tg_op='DELETE' then
    update hardware_commands set status='cancelled' where event_id=old.id and status='queued';
    return old;
  end if;
  if tg_op='UPDATE' and (old.parent_event_id is distinct from new.parent_event_id or old.user_id<>new.user_id) then
    update hardware_commands set status='cancelled'
      where event_id=old.id and user_id=old.user_id and status='queued';
    if old.user_id<>new.user_id then
      delete from hardware_event_actions where event_id=old.id and user_id=old.user_id;
    end if;
  end if;
  for a in select id,event_id from hardware_event_actions
      where user_id=new.user_id and event_id in (new.id,new.parent_event_id)
  loop
    -- Root cancellation may precede the app's bulk child update.
    perform hardware_schedule(a.id,case when a.event_id=new.id and tg_op='UPDATE'
      and (new.status='canceled' or old.status='canceled') then null else new.id end);
  end loop;
  return new;
end $$;
drop trigger if exists hardware_event_write on public.user_events;
create trigger hardware_event_write after insert or update of start_time,status,parent_event_id,user_id
  on public.user_events for each row execute function public.hardware_event_changed();
drop trigger if exists hardware_event_delete on public.user_events;
create trigger hardware_event_delete before delete on public.user_events
  for each row execute function public.hardware_event_changed();

create or replace function public.hardware_cancel_queue()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if tg_op='DELETE' then
    update hardware_commands set status='cancelled' where event_action_id=old.id and status='queued';
    return old;
  end if;
  new.token_hash := null;
  new.pairing_code_hash := null;
  new.pairing_expires_at := null;
  update hardware_commands set status='cancelled' where device_id=new.id and status='queued';
  return new;
end $$;
drop trigger if exists hardware_detach on public.hardware_event_actions;
create trigger hardware_detach after delete on public.hardware_event_actions
  for each row execute function public.hardware_cancel_queue();
drop trigger if exists hardware_revoke on public.hardware_devices;
create trigger hardware_revoke before update of revoked_at on public.hardware_devices
  for each row when (new.revoked_at is not null) execute function public.hardware_cancel_queue();

-- Serialize submission per owner. Replays consume no additional capacity.
-- A series is one submission regardless of the number of future occurrences.
create or replace function public.hardware_submit(
  p_user_id uuid, p_device_id uuid, p_action text, p_params jsonb, p_source text,
  p_key text, p_run_at timestamptz, p_event_id uuid, p_offset integer
) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  owner_bucket text := 'send:' || p_user_id;
  caps text[];
  cmd hardware_commands%rowtype;
  binding hardware_event_actions%rowtype;
  scheduled timestamptz := coalesce(p_run_at,now());
begin
  perform pg_advisory_xact_lock(hashtextextended(owner_bucket,0));
  select capabilities into caps from hardware_devices
    where id=p_device_id and user_id=p_user_id and revoked_at is null for share;
  if not found then return '{"code":"NOT_FOUND"}'; end if;
  if not (split_part(p_action,'.',1)=any(caps)) then return '{"code":"CAPABILITY_MISSING"}'; end if;
  if p_event_id is not null then
    perform 1 from user_events where id=p_event_id and user_id=p_user_id for share;
    if not found then return '{"code":"NOT_FOUND"}'; end if;
  else
    select * into cmd from hardware_commands where user_id=p_user_id and idempotency_key=p_key;
    if found then
      if cmd.device_id<>p_device_id or cmd.action<>p_action or cmd.params<>p_params
        or (p_run_at is not null and cmd.run_at<>p_run_at) or cmd.source='calendar' then
        return '{"code":"KEY_CONFLICT"}';
      end if;
      return jsonb_build_object('command',cmd);
    end if;
  end if;
  delete from hardware_attempts where attempted_at<=now()-interval '10 minutes';
  if (select count(*) from hardware_attempts where bucket=owner_bucket and attempted_at>now()-interval '1 minute')>=60 then
    return '{"code":"RATE_LIMITED"}';
  end if;
  insert into hardware_attempts(bucket) values(owner_bucket);
  if p_event_id is not null then
    insert into hardware_event_actions(user_id,device_id,event_id,action,params,offset_minutes)
      values(p_user_id,p_device_id,p_event_id,p_action,p_params,p_offset) returning * into binding;
    perform hardware_schedule(binding.id);
    return jsonb_build_object('event_action',binding);
  end if;
  insert into hardware_commands(user_id,device_id,action,params,source,run_at,expires_at,idempotency_key)
    values(p_user_id,p_device_id,p_action,p_params,p_source,scheduled,scheduled+interval '10 minutes',p_key)
    returning * into cmd;
  return jsonb_build_object('command',cmd);
end $$;

revoke execute on function public.hardware_event_changed(), public.hardware_cancel_queue(),
  public.hardware_schedule(uuid,uuid), public.hardware_claim(text,text,text,text,text,text[]),
  public.hardware_submit(uuid,uuid,text,jsonb,text,text,timestamptz,uuid,integer),
  public.hardware_poll(text),public.hardware_result(text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.hardware_schedule(uuid,uuid), public.hardware_claim(text,text,text,text,text,text[]),
  public.hardware_submit(uuid,uuid,text,jsonb,text,text,timestamptz,uuid,integer),
  public.hardware_poll(text),public.hardware_result(text,uuid,jsonb) to service_role;
commit;
