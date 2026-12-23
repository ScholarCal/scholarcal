begin;
do $$
begin
  if has_table_privilege('anon','public.campaign_email_recipients','SELECT')
    or has_table_privilege('authenticated','public.email_suppressions','SELECT') then
    raise exception 'Private campaign data exposed';
  end if;
  insert into public.campaign_email_recipients(campaign_key,email_normalized,unsubscribe_token_hash,status)
    values ('newsletter:test:fixture','fixture@example.com',repeat('a',64),'sending');
  begin
    insert into public.campaign_email_recipients(campaign_key,email_normalized,unsubscribe_token_hash)
      values ('newsletter:test:fixture','fixture@example.com',repeat('b',64));
    raise exception 'Duplicate claim allowed';
  exception when unique_violation then null;
  end;
  begin
    insert into public.campaign_email_recipients(campaign_key,email_normalized,unsubscribe_token_hash)
      values ('newsletter:2026-12','fixture@example.com',repeat('c',64));
    raise exception 'Missing member allowed';
  exception when check_violation then null;
  end;
end $$;
rollback;
