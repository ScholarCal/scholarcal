-- CRD-013..015. Invoker rights only. Never expose key material or provider metadata.
create or replace function public.credit_key_usage(p_account uuid, p_key uuid)
returns table(id uuid, label text, prefix text, active boolean, cap integer, spent bigint, held bigint)
language sql stable set search_path = public, pg_temp set timezone = 'UTC' as $$
  select k.id, k.label, k.key_prefix as prefix,
    k.revoked_at is null and (k.expires_at is null or k.expires_at > now()) as active,
    p.monthly_cap as cap,
    coalesce(sum((o.metadata->>'spend')::integer) filter (where o.status='settled'),0) as spent,
    coalesce(sum(o.quoted_max_credits) filter (where o.status='held'),0) as held
  from api_keys k
  left join credit_agent_policies p on p.key_id=k.id
  left join credit_wallets w on w.account_id=k.user_id
  left join credit_operations o on o.wallet_id=w.id and o.agent_id=k.id and o.mode='live'
    and o.status in ('held','settled') and o.created_at >= date_trunc('month',now())
  where k.user_id=p_account and (p_key is null or k.id=p_key)
  group by k.id,k.label,k.key_prefix,k.revoked_at,k.expires_at,p.monthly_cap
$$;

create or replace function public.credit_usage(p_account uuid)
returns jsonb language sql stable set search_path = public, pg_temp set timezone = 'UTC' as $$
  with wallet as (select id,status from credit_wallets where account_id=p_account),
  monthly as (
    select issued_credits,available_credits,expires_at from credit_grants
    where wallet_id=(select id from wallet) and source='monthly'
      and valid_from<=now() and expires_at>now() order by valid_from desc limit 1
  ), recent as (
    select o.id,o.operation_kind as kind,o.origin,k.label,o.status,o.created_at as time,
      case when o.status='held' then o.quoted_max_credits else coalesce(o.actual_credits,0) end as credits
    from credit_operations o left join api_keys k on k.id=o.agent_id and k.user_id=p_account
    where o.wallet_id=(select id from wallet) and o.mode='live'
    order by o.created_at desc,o.id desc limit 25
  ), rates as (
    select distinct on (operation_kind) operation_kind,credits_per_unit,unit
    from credit_tariffs where effective_from<=now() and (effective_to is null or effective_to>now())
    order by operation_kind,version desc
  )
  select credit_snapshot(p_account) || jsonb_build_object(
    'grant',coalesce(m.issued_credits,b.amount),
    'remaining',case when (select status from wallet)='suspended' then 0 else coalesce(m.available_credits,b.amount) end,
    'reset',coalesce(m.expires_at,b.ends),
    'rates',coalesce((select jsonb_object_agg(operation_kind,
      jsonb_build_object('price',credits_per_unit,'unit',unit)) from rates),'{}'),
    'activity',coalesce((select jsonb_agg(r order by r.time desc,r.id desc) from recent r),'[]'),
    'keys',coalesce((select jsonb_agg(k order by k.active desc,k.label,k.id)
      from credit_key_usage(p_account,null) k where k.active or k.spent+k.held>0),'[]')
  ) from credit_period(p_account) b left join monthly m on true
$$;

create or replace function public.credit_set_cap(p_account uuid, p_key uuid, p_cap integer)
returns boolean language sql set search_path = public, pg_temp as $$
  with changed as (
    update credit_agent_policies p set monthly_cap = p_cap from api_keys k
    where k.user_id=p_account and k.id=p_key and p.key_id=k.id and p_cap>=0
      and k.revoked_at is null and (k.expires_at is null or k.expires_at>now())
    returning p.key_id
  ) select exists(select from changed)
$$;

revoke execute on function public.credit_key_usage(uuid,uuid), public.credit_usage(uuid),
  public.credit_set_cap(uuid,uuid,integer) from public, anon, authenticated;
grant execute on function public.credit_key_usage(uuid,uuid), public.credit_usage(uuid),
  public.credit_set_cap(uuid,uuid,integer) to service_role;
