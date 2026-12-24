-- Serialize rotations for one account. RLS and auth.uid() scope every write.
create function public.register_apns_installation(
  p_installation_id uuid, p_endpoint text, p_device_label text, p_enabled boolean
) returns public.notification_subscriptions
language plpgsql security invoker set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  registered public.notification_subscriptions;
begin
  if owner_id is null or p_installation_id is null then
    raise exception 'Missing account or installation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('apns:' || owner_id::text, 0));

  -- Reuse the endpoint row when upgrading a legacy registration or restoring
  -- a previously retired token. Otherwise rotate the installation row in place.
  select * into registered from public.notification_subscriptions
    where user_id = owner_id and channel = 'mobile_push' and provider = 'apns'
      and (endpoint = p_endpoint or installation_id = p_installation_id)
    order by (endpoint = p_endpoint) desc, enabled desc, updated_at desc, id
    limit 1 for update;

  if found then
    update public.notification_subscriptions
      set endpoint = p_endpoint, installation_id = p_installation_id,
          device_label = p_device_label, enabled = p_enabled
      where id = registered.id and user_id = owner_id
      returning * into registered;
  else
    insert into public.notification_subscriptions
      (user_id, channel, provider, endpoint, installation_id, device_label, enabled)
      values (owner_id, 'mobile_push', 'apns', p_endpoint, p_installation_id, p_device_label, p_enabled)
      returning * into registered;
  end if;

  update public.notification_subscriptions set enabled = false
    where user_id = owner_id and channel = 'mobile_push' and provider = 'apns'
      and enabled and id <> registered.id
      and (installation_id = p_installation_id
        or (installation_id is null and device_label = p_device_label));
  return registered;
end;
$$;

revoke all on function public.register_apns_installation(uuid, text, text, boolean) from public, anon;
grant execute on function public.register_apns_installation(uuid, text, text, boolean) to authenticated;
