-- TCT-025. Materials a printer's owner keeps in stock. Additive and safe to run again.
create table if not exists public.print_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  materials text[] not null default '{}' check(cardinality(materials)<=20),
  color_days int not null default 3 check(color_days between 0 and 30),
  updated_at timestamptz not null default now()
);
alter table public.print_profiles enable row level security;
revoke all on public.print_profiles from public, anon, authenticated, service_role;

create or replace function public.contract_print_profile_save(p_user uuid,p_materials text[],p_color_days int) returns void
language sql security definer set search_path=pg_catalog,public as $$
  insert into public.print_profiles(user_id,materials,color_days) values(p_user,p_materials,p_color_days)
  on conflict(user_id) do update set materials=excluded.materials,color_days=excluded.color_days,updated_at=now();
$$;
revoke all on function public.contract_print_profile_save(uuid,text[],int) from public,anon,authenticated;
grant execute on function public.contract_print_profile_save(uuid,text[],int) to service_role;

-- The same pairing rules as contract_inbox. q is the contact's side of the pair, so
-- delegate_tasks in q.scopes means that contact allows offers from p_user.
create or replace function public.contract_print_profiles(p_user uuid) returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
  select jsonb_build_object(
    'own',(select jsonb_build_object('materials',materials,'color_days',color_days)
      from public.print_profiles where user_id=p_user),
    'contacts',coalesce((select jsonb_agg(distinct jsonb_build_object(
        'user_id',f.user_id,'materials',f.materials,'color_days',f.color_days))
      from public.claw_agent_pairs p
      join public.contact_connections cc on cc.id=p.contact_connection_id and cc.status='active'
      join public.claw_agent_pairs q on q.contact_connection_id=cc.id and q.local_did=p.peer_did and q.peer_did=p.local_did
      join public.print_profiles f on f.user_id=q.user_id
      where p.user_id=p_user and p.status='active' and q.status='active' and q.user_id<>p_user
        and 'delegate_tasks'=any(q.scopes) and cardinality(f.materials)>0
        and cc.user_a_id=least(p_user,q.user_id) and cc.user_b_id=greatest(p_user,q.user_id)),'[]'::jsonb));
$$;
revoke all on function public.contract_print_profiles(uuid) from public,anon,authenticated;
grant execute on function public.contract_print_profiles(uuid) to service_role;
