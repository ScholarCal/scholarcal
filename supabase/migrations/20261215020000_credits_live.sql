-- CRD-007..012. All entry points are invoker-rights, service role only.
create table if not exists public.credit_agent_policies (
  key_id uuid primary key references public.api_keys(id) on delete cascade,
  allow_writes boolean not null default false,
  monthly_cap integer not null default 0 check (monthly_cap >= 0)
);
alter table public.credit_agent_policies enable row level security;
revoke all on public.credit_agent_policies from public, anon, authenticated;
grant all on public.credit_agent_policies to service_role;

-- Queue items use the server-generated operation UUID as their item id.
-- The marker survives flag changes. It confers no authority to spend.
alter table public.youtube_summary_job_items add column if not exists credit_reserved boolean not null default false;
create index if not exists credit_outstanding on public.credit_operations(hold_expires_at)
  where mode='live' and status='held';

create or replace function public.credit_period(p_account uuid)
returns table(tier public.billing_tier, starts timestamptz, ends timestamptz, amount integer)
language plpgsql stable set search_path = public, pg_temp set timezone = 'UTC' as $$
declare
  anchor timestamptz;
  term_end timestamptz;
  n integer;
begin
  tier := effective_billing_tier(p_account);
  starts := date_trunc('month', now());
  ends := starts + interval '1 month';
  if tier = 'dev' then return next; return; end if;
  if tier <> 'free' then
    select current_period_start,current_period_end into anchor,term_end
    from billing_provider_subscriptions s
    where s.user_id=p_account and s.billing_tier=tier and s.environment='production'
      and s.status in ('active','trialing') and isfinite(current_period_start)
      and isfinite(current_period_end) and current_period_start <= now() and current_period_end > now()
    order by current_period_start desc limit 1;
    if found then
      -- Always advance from the original anchor (Jan 31 -> Feb 28 -> Mar 31).
      n := (extract(year from now())-extract(year from anchor))*12
           + extract(month from now())-extract(month from anchor);
      if anchor + make_interval(months=>n) > now() then n := n-1; end if;
      starts := anchor + make_interval(months=>n);
      ends := least(term_end,anchor + make_interval(months=>n+1));
    end if;
  end if;
  select monthly_credits into strict amount from credit_plan_grants g
    where g.billing_tier=tier and effective_from<=now() and (effective_to is null or effective_to>now())
    order by version desc limit 1;
  return next;
end $$;

create or replace function public.credit_quote(p_kind text,p_units integer)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('kind',p_kind,'version',version,'units',p_units,
    'max',p_units*credits_per_unit,'expires',least(now()+interval '2 minutes',effective_to))
  from credit_tariffs where operation_kind=p_kind and effective_from<=now()
    and (effective_to is null or effective_to>now()) and p_units>=0
  order by version desc limit 1
$$;

create or replace function public.credit_reserve(
  p_account uuid,p_key text,p_quote jsonb,p_agent uuid default null,p_write boolean default false,
  p_recording uuid default null,p_seconds numeric default null)
returns jsonb language plpgsql set search_path = public, pg_temp set timezone = 'UTC' as $$
declare
  w credit_wallets;
  period record;
  policy credit_agent_policies;
  g credit_grants;
  op uuid;
  k text := p_quote->>'kind';
  units integer := (p_quote->>'units')::integer;
  priced jsonb;
  maximum integer;
  remaining integer;
  take integer;
  spent bigint;
  prior numeric;
  pending boolean;
  discounted boolean;
begin
  insert into credit_wallets(account_id) values(p_account) on conflict do nothing;
  select * into strict w from credit_wallets where account_id=p_account for update;
  if w.status='suspended' then raise exception 'WALLET_SUSPENDED'; end if;
  if exists(select 1 from credit_operations where wallet_id=w.id and idempotency_key=p_key)
    then raise exception 'CREDIT_REPLAY'; end if;
  priced := credit_quote(k,units);
  if priced is null or (priced-'expires') is distinct from (p_quote-'expires')
    or coalesce((p_quote->>'expires')::timestamptz,'-infinity') <= clock_timestamp()
    then raise exception 'QUOTE_EXPIRED'; end if;
  select * into strict period from credit_period(p_account);
  if k='meeting_transcription' then
    if p_recording is null or p_seconds is null or p_seconds<=0 or units<>ceil(p_seconds/60)
      then raise exception 'INVALID_AUDIO'; end if;
    -- Concurrent segments can settle in any order. Reserve the worst case
    -- while another segment is pending, otherwise use already paid seconds.
    select coalesce(sum((metadata->>'seconds')::numeric) filter(where status='settled'),0),
           bool_or(status='held'),
           bool_or(status='held' and credit_operations.units < ceil((metadata->>'seconds')::numeric/60))
      into prior,pending,discounted
    from credit_operations where wallet_id=w.id and mode='live' and operation_kind=k
      and effect_ref=p_recording::text;
    -- A chunk using a previously paid fraction must finish before another
    -- chunk can consume that fraction. The caller can retry the busy claim.
    if discounted then raise exception 'AUDIO_SEGMENT_BUSY'; end if;
    if not coalesce(pending,false) then
      units := ceil((prior+p_seconds)/60)-ceil(prior/60);
    end if;
  end if;
  maximum := (credit_quote(k,units)->>'max')::integer;
  if k='connected_agent_change' and p_agent is null then raise exception 'AGENT_WRITE_FORBIDDEN'; end if;
  if p_agent is not null then
    select a.* into policy from credit_agent_policies a join api_keys b on b.id=a.key_id
      where b.user_id=p_account and a.key_id=p_agent and b.revoked_at is null
        and (b.expires_at is null or b.expires_at>now());
    if not found or ((p_write or k='connected_agent_change') and not policy.allow_writes)
      then raise exception 'AGENT_WRITE_FORBIDDEN'; end if;
    select coalesce(sum(case when status='held' then quoted_max_credits
      else (metadata->>'spend')::integer end),0) into spent
      from credit_operations where wallet_id=w.id and mode='live' and agent_id=p_agent
      and status in ('held','settled') and created_at>=date_trunc('month',now());
    if spent+maximum>policy.monthly_cap then raise exception 'AGENT_SPEND_CAP_REACHED'; end if;
  end if;

  update credit_wallets set status='active',updated_at=now() where id=w.id;
  if period.tier <> 'dev' and not exists (
    select 1 from credit_grants where wallet_id=w.id and source='monthly'
      and valid_from<=now() and expires_at>now()
  ) then
    insert into credit_grants(wallet_id,source,source_ref,issued_credits,available_credits,valid_from,expires_at)
    values(w.id,'monthly',w.id||':'||extract(epoch from period.starts),period.amount,period.amount,period.starts,period.ends)
    returning * into g;
    insert into credit_ledger(wallet_id,grant_id,event_type,available_delta,event_key)
      values(w.id,g.id,'grant',period.amount,'grant:'||g.id);
  end if;
  insert into credit_operations(wallet_id,agent_id,operation_kind,origin,mode,idempotency_key,
    tariff_version,units,quoted_max_credits,status,hold_expires_at,effect_ref,metadata)
  values(w.id,p_agent,k,case when p_agent is null then 'app' else 'connected_agent' end,'live',p_key,
    (priced->>'version')::integer,units,maximum,'held',
    now()+case when k='youtube_summary' then interval '24 hours' else interval '15 minutes' end,
    p_recording::text,jsonb_build_object('dev',period.tier='dev','seconds',p_seconds))
  returning id into op;

  remaining := case when period.tier='dev' then 0 else maximum end;
  for g in select * from credit_grants where wallet_id=w.id and available_credits>0
    and valid_from<=now() and (expires_at is null or expires_at>now())
    order by (source='monthly') desc,valid_from,created_at,id for update
  loop
    exit when remaining=0;
    take := least(remaining,g.available_credits);
    update credit_grants set available_credits=available_credits-take,held_credits=held_credits+take,
      updated_at=now() where id=g.id;
    insert into credit_allocations(operation_id,grant_id,held_credits) values(op,g.id,take);
    insert into credit_ledger(wallet_id,grant_id,operation_id,event_type,available_delta,held_delta,event_key)
      values(w.id,g.id,op,'reserve',-take,take,'reserve:'||op||':'||g.id);
    remaining := remaining-take;
  end loop;
  if remaining>0 then raise exception 'INSUFFICIENT_CREDITS'; end if;
  return jsonb_build_object('id',op,'max',maximum,'tier',period.tier);
end $$;

-- A NULL actual releases. A released key can be retried with a fresh operation
-- id, so a late callback can never finish a newer attempt.
create or replace function public.credit_finish(p_account uuid,p_operation uuid,p_actual integer,
  p_audio jsonb default null,p_usage jsonb default '{}',p_cost numeric default null)
returns boolean language plpgsql set search_path = public, pg_temp as $$
declare
  w uuid;
  o credit_operations;
  a record;
  remaining integer;
  take integer;
  prior numeric;
  rate integer;
  actual integer := p_actual;
begin
  select id into strict w from credit_wallets where account_id=p_account for update;
  select * into strict o from credit_operations where id=p_operation and wallet_id=w and mode='live' for update;
  if o.status<>'held' then return o.status='settled'; end if;
  if actual is not null and o.operation_kind='meeting_transcription' then
    -- Bind the durable transcript and debit to the same active claim.
    update meeting_audio_segment_jobs set status='succeeded',attempt_token=null,lease_expires_at=null,
      transcript_text=p_audio->>'text',transcribe_code='AUDIO_TRANSCRIBE_OK',failure_reason=null,
      completed_at=now(),updated_at=now()
    where user_id=p_account and meeting_id=o.effect_ref::uuid and id=(p_audio->>'job')::uuid
      and verified_duration_seconds=round((o.metadata->>'seconds')::numeric,3)
      and status='processing' and attempt_token=(p_audio->>'token')::uuid
      and usage_reservation_id is null and length(trim(p_audio->>'text')) between 1 and 2000000;
    if not found then raise exception 'AUDIO_SEGMENT_ATTEMPT_STALE'; end if;
    select coalesce(sum((metadata->>'seconds')::numeric),0) into prior from credit_operations
      where wallet_id=w and mode='live' and operation_kind=o.operation_kind and status='settled'
        and effect_ref=o.effect_ref;
    select credits_per_unit into strict rate from credit_tariffs
      where operation_kind=o.operation_kind and version=o.tariff_version;
    actual := rate*(ceil((prior+(o.metadata->>'seconds')::numeric)/60)-ceil(prior/60));
  end if;
  if actual<0 or actual>o.quoted_max_credits then raise exception 'INVALID_ACTUAL'; end if;
  remaining := case when (o.metadata->>'dev')::boolean then 0 else coalesce(actual,0) end;
  update credit_operations set status=case when actual is null then 'released' else 'settled' end,
    actual_credits=remaining,metadata=metadata||jsonb_build_object('spend',coalesce(actual,0)),
    provider_usage=p_usage,provider_cost_usd=p_cost,updated_at=now(),
    idempotency_key=case when actual is null then 'released:'||id else idempotency_key end
    where id=o.id;
  for a in select ca.* from credit_allocations ca join credit_grants g on g.id=ca.grant_id
    where ca.operation_id=o.id order by (g.source='monthly') desc,g.valid_from,g.created_at,g.id
  loop
    take := least(remaining,a.held_credits);
    update credit_grants set held_credits=held_credits-a.held_credits,
      available_credits=available_credits+a.held_credits-take,updated_at=now() where id=a.grant_id;
    update credit_allocations set held_credits=0,settled_credits=take,updated_at=now() where id=a.id;
    if take>0 then
      insert into credit_ledger(wallet_id,grant_id,operation_id,event_type,held_delta,event_key)
        values(w,a.grant_id,o.id,'settle',-take,'settle:'||a.id);
    end if;
    if a.held_credits>take then
      insert into credit_ledger(wallet_id,grant_id,operation_id,event_type,available_delta,held_delta,event_key)
        values(w,a.grant_id,o.id,'release',a.held_credits-take,take-a.held_credits,'release:'||a.id);
    end if;
    remaining := remaining-take;
  end loop;
  if remaining<>0 then raise exception 'UNFUNDED'; end if;
  return actual is not null;
end $$;

create or replace function public.credit_finish_video(p_item_id uuid,p_lease_token uuid,p_status text,
  p_meeting_id uuid,p_error text,p_ingestion_method text)
returns boolean language plpgsql set search_path = public, pg_temp as $$
declare
  owner_id uuid;
  maximum integer;
begin
  select w.account_id,o.quoted_max_credits into strict owner_id,maximum
    from credit_operations o join credit_wallets w on w.id=o.wallet_id
    join youtube_summary_job_items i on i.id=o.id and i.user_id=w.account_id
    where o.id=p_item_id and o.status='held' and o.operation_kind='youtube_summary'
      and o.mode='live' and i.credit_reserved for update of w;
  if not settle_youtube_summary_item(p_item_id,p_lease_token,p_status,p_meeting_id,p_error,p_ingestion_method)
    then return false; end if;
  if credit_finish(owner_id,p_item_id,case when p_status='completed' then maximum end)
     is distinct from (p_status='completed') then raise exception 'QUOTE_EXPIRED'; end if;
  return true;
end $$;

create or replace function public.credit_reconcile()
returns integer language plpgsql set search_path = public, pg_temp as $$
declare
  r record;
  n integer := 0;
begin
  for r in select w.account_id,o.id from credit_operations o join credit_wallets w on w.id=o.wallet_id
    where o.mode='live' and o.status='held' and o.hold_expires_at<=now()
    order by o.hold_expires_at limit 100 for update of w skip locked
  loop
    perform credit_finish(r.account_id,r.id,null);
    n := n+1;
  end loop;
  return n;
end $$;

-- Project an unissued grant without activating a wallet on GET.
create or replace function public.credit_snapshot(p_account uuid)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  with wallet as (select * from credit_wallets where account_id=p_account),
  grants as (select * from credit_grants where wallet_id=(select id from wallet)
    and valid_from<=now() and (expires_at is null or expires_at>now())),
  ops as (select operation_kind,status,quoted_max_credits,actual_credits,created_at,hold_expires_at
    from credit_operations where wallet_id=(select id from wallet) and mode='live')
  select jsonb_build_object('tier',tier,'unlimited',tier='dev','balance',
    case when tier='dev' then null when (select status from wallet)='suspended' then 0
    else coalesce((select sum(available_credits) from grants),0)
       + case when exists(select 1 from grants where source='monthly') then 0 else amount end end,
    'holds',coalesce((select jsonb_agg(h) from ops h where status='held'),'[]'),
    'activity',coalesce((select jsonb_agg(a) from (select * from ops order by created_at desc limit 25) a),'[]'))
  from credit_period(p_account)
$$;

do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
    and proname in ('credit_period','credit_quote','credit_reserve','credit_finish',
      'credit_finish_video','credit_reconcile','credit_snapshot')
  loop
    execute format('revoke execute on function %s from public, anon, authenticated',f);
    execute format('grant execute on function %s to service_role',f);
  end loop;
end $$;
