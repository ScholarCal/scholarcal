-- ORG-012..016. Rollback: archive invitations, drop organization_invitations
-- and organization_invite_sends, then drop public.sync_organization_invitation().
-- Drop trigger organization_viewer_access on public.organization_members and
-- function public.apply_organization_viewer_access().
-- Resolve viewer memberships with owners before restoring the old three-role CHECK.
alter table public.organization_members drop constraint organization_members_role_check,
  add constraint organization_members_role_check check (role in ('owner','admin','member','viewer'));

create table public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations on delete cascade,
  email text not null check (email = lower(btrim(email)) and email <> ''),
  role text not null check (role in ('owner','admin','member','viewer')),
  invited_by uuid references auth.users on delete set null,
  invitee_id uuid references auth.users on delete set null,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  last_sent_at timestamptz,
  send_count integer not null default 0,
  accepted_at timestamptz,
  accepted_by uuid references auth.users on delete set null,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  check (accepted_at is null or revoked_at is null)
);
create unique index organization_invitations_open on public.organization_invitations
  (organization_id,lower(email)) where accepted_at is null and revoked_at is null;
alter table public.organization_invitations enable row level security;
revoke all on public.organization_invitations from public, anon, authenticated;
grant select on public.organization_invitations to authenticated;
grant all on public.organization_invitations to service_role;
create policy organization_invitations_read on public.organization_invitations for select to authenticated
  using (public.is_organization_member(auth.uid(), organization_id));

-- Existing in-app invites remain actionable for seven days. Only Resend issues a link.
insert into public.organization_invitations(organization_id,email,role,invited_by,invitee_id,token_hash,created_at)
select m.organization_id,lower(trim(u.email)),m.role,m.invited_by,m.user_id,'legacy-'||gen_random_uuid(),m.invited_at
from public.organization_members m join auth.users u on u.id=m.user_id
where m.accepted_at is null and nullif(trim(u.email),'') is not null;

-- Count attempts including rotations, independently of successful delivery receipts.
create table public.organization_invite_sends (
  organization_id uuid references public.organizations on delete cascade not null,
  email text not null, attempted_at timestamptz not null default now()
);
create index organization_invite_sends_recent on public.organization_invite_sends(organization_id,attempted_at);
alter table public.organization_invite_sends enable row level security;
revoke all on public.organization_invite_sends from public, anon, authenticated;
grant all on public.organization_invite_sends to service_role;

-- Keep the pending membership and token in one transaction, including concurrent
-- Settings and email actions. Never overwrite an already accepted membership.
create function public.sync_organization_invitation() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op='INSERT' or old.token_hash is distinct from new.token_hash then
    perform pg_advisory_xact_lock(hashtextextended(new.organization_id::text, 0));
    if (select count(*) from public.organization_invite_sends where organization_id=new.organization_id
        and attempted_at > now()-interval '1 day') >= 50
       or (tg_op='INSERT' and exists (select from public.organization_invite_sends
         where organization_id=new.organization_id and email=new.email and attempted_at > now()-interval '10 minutes')) then
      raise exception 'organization_invite_rate_limit';
    end if;
    insert into public.organization_invite_sends(organization_id,email) values(new.organization_id,new.email);
  end if;
  if tg_op='UPDATE' and old.invitee_id is not null and
      (new.revoked_at is not null or old.invitee_id is distinct from new.invitee_id) then
    delete from public.organization_members where organization_id=new.organization_id
      and user_id=old.invitee_id and accepted_at is null;
  end if;
  if new.revoked_at is not null then return new; end if;
  if new.accepted_at is not null and (new.expires_at <= now() or new.accepted_by is null or new.accepted_by is distinct from new.invitee_id
      or not exists (select from auth.users where id=new.accepted_by and lower(email)=new.email)) then
    raise exception 'invalid invitation';
  end if;
  if new.invitee_id is not null then
    insert into public.organization_members(organization_id,user_id,role,invited_by,invited_at,accepted_at)
      values(new.organization_id,new.invitee_id,new.role,new.invited_by,new.created_at,new.accepted_at)
      on conflict (organization_id,user_id) do update set role=excluded.role, invited_by=excluded.invited_by,
        accepted_at=excluded.accepted_at where organization_members.accepted_at is null;
    if not found then raise exception 'already a member'; end if;
  end if;
  return new;
end $$;
create trigger organization_invitation_sync after insert or update of role, token_hash, revoked_at, accepted_at
  on public.organization_invitations for each row execute function public.sync_organization_invitation();

-- Downgrades must not leave a writable calendar grant if the application
-- disconnects before its normal calendar sync. Preserve actual ownership.
create function public.apply_organization_viewer_access() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select from public.shared_calendars where organization_id=new.organization_id
             and owner_id=new.user_id) then
    raise exception 'transfer calendar ownership before changing to viewer';
  end if;
  insert into public.shared_calendar_members(calendar_id,user_id,role,accepted_at,can_view_owner_calendar)
    select id,new.user_id,'viewer',new.accepted_at,false from public.shared_calendars
    where organization_id=new.organization_id
    on conflict (calendar_id,user_id) do update set role='viewer',
      accepted_at=coalesce(shared_calendar_members.accepted_at,excluded.accepted_at);
  return new;
end $$;
create trigger organization_viewer_access after insert or update of role, accepted_at
  on public.organization_members for each row when (new.role='viewer' and new.accepted_at is not null)
  execute function public.apply_organization_viewer_access();
