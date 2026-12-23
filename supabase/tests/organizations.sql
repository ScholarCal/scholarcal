-- ORG-001, ORG-007. Disposable CI baseline only.
\ir ../migrations/20261223100000_organizations.sql
\ir ../migrations/20261223100000_organizations.sql
\ir ../migrations/20261223150000_organization_invitations.sql
begin;
insert into auth.users(id,email) values
 ('b1111111-1111-4111-8111-111111111111','owner@example.invalid'),
 ('b2222222-2222-4222-8222-222222222222','member@example.invalid'),
 ('b3333333-3333-4333-8333-333333333333','outsider@example.invalid'),
 ('b4444444-4444-4444-8444-444444444444','invitee@example.invalid');

insert into organizations(id,name,owner_id) values
 ('0a000000-0000-4000-8000-000000000001','Acme','b1111111-1111-4111-8111-111111111111');
insert into organization_members(organization_id,user_id,role,accepted_at) values
 ('0a000000-0000-4000-8000-000000000001','b1111111-1111-4111-8111-111111111111','owner',now()),
 ('0a000000-0000-4000-8000-000000000001','b2222222-2222-4222-8222-222222222222','viewer',now()),
 ('0a000000-0000-4000-8000-000000000001','b4444444-4444-4444-8444-444444444444','member',null);

insert into shared_calendars(id,name,owner_id,calendar_type,organization_id) values
 ('0c000000-0000-4000-8000-000000000001','Acme work','b1111111-1111-4111-8111-111111111111','work','0a000000-0000-4000-8000-000000000001');
insert into shared_calendar_members(id,calendar_id,user_id,role,accepted_at) values
 (gen_random_uuid(),'0c000000-0000-4000-8000-000000000001','b1111111-1111-4111-8111-111111111111','owner',now()),
 (gen_random_uuid(),'0c000000-0000-4000-8000-000000000001','b2222222-2222-4222-8222-222222222222','viewer',now());

insert into user_events(id,user_id,title,start_time,end_time,status,shared_calendar_id) values
 ('0e000000-0000-4000-8000-000000000001','b1111111-1111-4111-8111-111111111111','Agent job',now(),now()+interval '1 hour','confirmed','0c000000-0000-4000-8000-000000000001'),
 ('0e000000-0000-4000-8000-000000000002','b1111111-1111-4111-8111-111111111111','Review',now()+interval '2 hour',now()+interval '3 hour','confirmed','0c000000-0000-4000-8000-000000000001');
insert into event_work_items(event_id,status,links) values
 ('0e000000-0000-4000-8000-000000000001','done','["https://github.com/x/y/pull/1"]');
insert into event_assignments(event_id,organization_id,assignee_user_id,assigned_by,role,instructions,depends_on_event_id) values
 ('0e000000-0000-4000-8000-000000000002','0a000000-0000-4000-8000-000000000001','b2222222-2222-4222-8222-222222222222','b1111111-1111-4111-8111-111111111111','reviewer','Review the PRs','0e000000-0000-4000-8000-000000000001');

insert into notes(id,user_id,title,content_json,plain_text,organization_id) values
 ('0d000000-0000-4000-8000-000000000001','b1111111-1111-4111-8111-111111111111','Org note','{}','org','0a000000-0000-4000-8000-000000000001'),
 ('0d000000-0000-4000-8000-000000000002','b1111111-1111-4111-8111-111111111111','Private','{}','private',null),
 ('0d000000-0000-4000-8000-000000000003','b1111111-1111-4111-8111-111111111111','Shared','{}','shared',null);
insert into note_shares(note_id,shared_with_user_id,permission,shared_by) values
 ('0d000000-0000-4000-8000-000000000003','b3333333-3333-4333-8333-333333333333','view','b1111111-1111-4111-8111-111111111111');

do $$
declare t text;
begin
  foreach t in array array['organization_invitations','organizations','organization_members','event_assignments','event_work_items','note_shares'] loop
    assert (select relrowsecurity from pg_class where oid=t::regclass), t||' rls';
    assert not has_table_privilege('authenticated', t, 'INSERT'), t||' insert';
    assert not has_table_privilege('authenticated', t, 'UPDATE'), t||' update';
    assert not has_table_privilege('authenticated', t, 'DELETE'), t||' delete';
    assert not has_table_privilege('anon', t, 'SELECT'), t||' anon';
  end loop;
  -- ORG-001: the widened CHECK accepts the new entity types.
  insert into notification_queue(user_id,entity_type,entity_id,channel,title,body,scheduled_for,status,idempotency_key)
  values ('b2222222-2222-4222-8222-222222222222','event_assignment',gen_random_uuid(),'in_app','t','b',now(),'pending','org-test-1');
end $$;

insert into organization_invitations(organization_id,email,role,token_hash)
values ('0a000000-0000-4000-8000-000000000001','new@example.invalid','viewer','test');
set local role authenticated;

-- Accepted member: sees the org, both members rows, the assignment, the work item, the org note.
select set_config('request.jwt.claim.sub','b2222222-2222-4222-8222-222222222222', true);
do $$ begin
  assert (select count(*) from organization_invitations)=1;
  assert (select count(*) from organizations) = 1, 'member sees org';
  assert (select count(*) from organization_members) = 3, 'member sees members';
  assert (select count(*) from event_assignments) = 1, 'member sees assignment';
  assert (select count(*) from event_work_items) = 1, 'member sees work item';
  assert (select count(*) from notes where id='0d000000-0000-4000-8000-000000000001') = 1, 'member reads org note';
  assert (select count(*) from notes where id='0d000000-0000-4000-8000-000000000002') = 0, 'member cannot read private note';
  assert (select count(*) from notes where id='0d000000-0000-4000-8000-000000000003') = 0, 'member cannot read note shared with someone else';
end $$;

-- Outsider: sees nothing of the org; reads only the note shared with them.
select set_config('request.jwt.claim.sub','b3333333-3333-4333-8333-333333333333', true);
do $$ begin
  assert (select count(*) from organization_invitations)=0;
  assert (select count(*) from organizations) = 0, 'outsider org';
  assert (select count(*) from organization_members) = 0, 'outsider members';
  assert (select count(*) from event_assignments) = 0, 'outsider assignments';
  assert (select count(*) from event_work_items) = 0, 'outsider work';
  assert (select count(*) from notes) = 1, 'outsider reads only the shared note';
  assert (select count(*) from note_shares) = 1, 'outsider sees own share';
end $$;

-- Pending invitee: sees the organization name and own row only, not other members or org notes.
select set_config('request.jwt.claim.sub','b4444444-4444-4444-8444-444444444444', true);
do $$ begin
  assert (select count(*) from organizations) = 1, 'invitee sees org name';
  assert (select count(*) from organization_members) = 1, 'invitee sees only own row';
  assert (select count(*) from notes) = 0, 'invitee reads no org notes before accepting';
  assert (select count(*) from event_assignments) = 0, 'invitee sees no assignments';
end $$;

reset role;
do $$
declare org uuid := '0a000000-0000-4000-8000-000000000001';
        who uuid := 'b3333333-3333-4333-8333-333333333333';
begin
  update organization_invitations set revoked_at=now() where token_hash='test';
  begin
    insert into organization_invitations(organization_id,email,role,token_hash)
      values(org,'new@example.invalid','viewer','repeat');
    raise exception 'missing cooldown';
  exception when raise_exception then assert sqlerrm='organization_invite_rate_limit'; end;
  insert into organization_invitations(organization_id,email,role,token_hash,invitee_id)
    values(org,'outsider@example.invalid','viewer','first',who);
  assert exists(select from organization_members where user_id=who and accepted_at is null);
  update organization_invitations set token_hash='second' where token_hash='first';
  update organization_invitations set accepted_at=now(), accepted_by=who where token_hash='second';
  assert exists(select from organization_members where user_id=who and accepted_at is not null and role='viewer');
  assert exists(select from shared_calendar_members where user_id=who and role='viewer' and accepted_at is not null);
  insert into organization_invite_sends(organization_id,email) select org,'seed' from generate_series(1,47);
  begin
    insert into organization_invitations(organization_id,email,role,token_hash)
      values(org,'limit@example.invalid','viewer','limit');
    raise exception 'missing daily cap';
  exception when raise_exception then assert sqlerrm='organization_invite_rate_limit'; end;
end $$;
rollback;
