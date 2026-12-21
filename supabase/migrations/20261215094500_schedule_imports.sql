-- SCH-001/002. API-only proposals. Store structured meetings, never file bytes.
create table if not exists public.schedule_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  fingerprint text not null,
  proposal jsonb not null,
  source_tag text not null,
  receipt jsonb,
  created_at timestamptz not null default now(),
  unique (user_id, fingerprint)
);
alter table public.schedule_imports enable row level security;
revoke all on public.schedule_imports from anon, authenticated;
grant select, insert, update on public.schedule_imports to service_role;

-- Lock the proposal, then insert occurrences and persist the receipt together.
-- A retry after a timeout cannot create a second batch.
create or replace function public.commit_schedule_import(
  p_user uuid, p_id uuid, p_rows jsonb, p_start date, p_end date
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  item public.schedule_imports%rowtype;
  inserted jsonb;
  result jsonb;
  calendar uuid;
begin
  select * into strict item from public.schedule_imports
    where user_id = p_user and id = p_id for update;
  if item.receipt is not null then
    return jsonb_build_object('receipt', item.receipt);
  end if;
  calendar := nullif(item.proposal->>'calendar_id', 'personal')::uuid;
  if calendar is not null and not exists (
    select 1 from public.shared_calendars where id = calendar and owner_id = p_user
  ) and not exists (
    select 1 from public.shared_calendar_members where calendar_id = calendar
      and user_id = p_user and accepted_at is not null and role in ('owner','editor')
  ) then
    raise exception 'Calendar is not writable';
  end if;
  with saved as (
    insert into public.user_events (user_id, title, description, location, start_time, end_time,
      status, source, shared_calendar_id, tags, is_recurring, recurrence_rule, reminder_schedule)
    select p_user, r.title, r.description, r.location, r.start_time, r.end_time,
      'scheduled', 'schedule_upload_ai', calendar, r.tags, true, r.recurrence_rule, r.reminder_schedule
    from jsonb_populate_recordset(null::public.user_events, p_rows) r
    returning id, user_id, title, start_time, end_time, status, all_day, version, source, reminder_schedule
  ) select jsonb_agg(saved) into inserted from saved;
  if inserted is null then raise exception 'Empty schedule'; end if;
  result := jsonb_build_object('status','imported','id',p_id,'imported',jsonb_array_length(inserted),
    'term_start',p_start,'term_end',p_end,'calendar_id',item.proposal->>'calendar_id',
    'warnings',item.proposal->'warnings');
  update public.schedule_imports set receipt = result where id = p_id and user_id = p_user;
  insert into public.audit_events(entity_type,entity_id,event_type,actor_type,actor_id,payload)
    values ('schedule_upload',p_id,'SCHEDULE_IMAGE_IMPORTED','user',p_user,result);
  update public.user_settings set walkthrough_progress = jsonb_set(
    '{"current_step_id":null,"completed":[],"skipped":[]}'::jsonb || coalesce(walkthrough_progress, '{}'::jsonb), '{completed}',
    coalesce(walkthrough_progress->'completed','[]'::jsonb) || '["agent-schedule"]'::jsonb)
    where user_id = p_user
      and not (coalesce(walkthrough_progress->'completed','[]'::jsonb) ? 'agent-schedule')
      and jsonb_array_length(coalesce(walkthrough_progress->'completed','[]'::jsonb)) < 50;
  return jsonb_build_object('receipt',result,'rows',inserted);
end;
$$;
revoke all on function public.commit_schedule_import(uuid,uuid,jsonb,date,date) from public, anon, authenticated;
grant execute on function public.commit_schedule_import(uuid,uuid,jsonb,date,date) to service_role;
