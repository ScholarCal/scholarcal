-- The session route verifies possession first. Re-enrolling a revoked id
-- or replacing a prior public key must never silently change the record.
create or replace function public.contract_register_iphone(p_user uuid,p_key uuid,p_public text)
returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  if p_user is null or p_key is null or p_public is null or p_public !~ '^[a-zA-Z0-9_-]{43}$' then return false; end if;
  insert into public.owner_signing_keys(user_id,key_id,public_key,platform)
    values(p_user,p_key,p_public,'iphone') on conflict(user_id,key_id) do nothing;
  return exists(select 1 from public.owner_signing_keys where user_id=p_user and key_id=p_key
    and platform='iphone' and public_key=p_public and revoked_at is null);
end $$;
revoke all on function public.contract_register_iphone(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.contract_register_iphone(uuid,uuid,text) to service_role;
