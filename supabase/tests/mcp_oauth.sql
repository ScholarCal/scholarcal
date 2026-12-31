-- Run only on a disposable migrated fixture, with one synthetic auth user.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
 u uuid:=(select id from auth.users order by id limit 1);
 g oauth_grants;
 t text;
 p jsonb:= '{"client":"fixture","name":"Fixture","host":"app.example","redirect":"https://app.example/cb","scopes":["agent:read"],"resource":"https://scholarcal.com/api/mcp","challenge":"proof","code":"c","backing":"never-issued"}';
 x jsonb:=p||'{"digest":"c","kind":"code","access":"a","refresh":"r","ttl":3600}'::jsonb;
 resources text[]:=array[p->>'resource'];
begin
 assert u is not null;
 foreach t in array array['oauth_grants','oauth_clients','oauth_tokens','oauth_limits','oauth_consent'] loop
  assert (select relrowsecurity from pg_class where oid=('public.'||t)::regclass);
  assert not has_table_privilege('authenticated','public.'||t,'select,insert,update,delete');
  assert not has_table_privilege('anon','public.'||t,'select,insert,update,delete');
 end loop;
 assert not has_function_privilege('authenticated','mcp_exchange(jsonb)','execute');
 assert mcp_approve(u,p,true,25);
 select * into strict g from oauth_grants where user_id=u and client_id='fixture';
 assert exists(select from credit_agent_policies where key_id=g.key_id and not allow_writes and monthly_cap=500);
 assert mcp_exchange(x||'{"challenge":"wrong"}') is null;
 assert mcp_exchange(x||'{"resource":"wrong"}') is null;
 assert mcp_exchange(x||'{"redirect":"wrong"}') is null;
 assert mcp_exchange(x) is not null;
 assert mcp_validate('a',resources)->>'userId'=u::text;
 assert mcp_validate('a',array['wrong']) is null;
 assert mcp_validate('a',resources) is not null;
 assert mcp_exchange(x) is null;
 assert mcp_validate('a',resources) is null;
 assert (select revoked_reason='code_replay' from oauth_grants where id=g.id);
 assert not exists(select from oauth_tokens where grant_id=g.id and revoked_at is null);
 assert mcp_approve(u,p,true,25);
 assert mcp_exchange(x) is not null;
 x:=x||'{"kind":"refresh","digest":"r","refresh":"r2","access":"a2"}'::jsonb;
 assert mcp_exchange(x||'{"scope":["agent:write"]}')->>'error'='invalid_scope';
 assert mcp_exchange(x) is not null;
 assert mcp_exchange(x) is null;
 assert mcp_validate('a2',resources) is null;
 assert (select revoked_reason='refresh_replay' from oauth_grants where id=g.id);
 assert mcp_approve(u,p,true,25);
 assert mcp_exchange(p||'{"digest":"c","kind":"code","access":"a","refresh":"r","ttl":3600}') is not null;
 update oauth_tokens set expires_at=now() where digest in ('a','r');
 assert mcp_validate('a',resources) is null;
 assert mcp_exchange(x) is null;
 assert (select revoked_at is null from oauth_grants where id=g.id);
 perform mcp_disconnect(g.id,u,'owner');
 assert (select revoked_at is not null from api_keys where id=g.key_id);
 assert not exists(select from oauth_tokens where grant_id=g.id and revoked_at is null);
 assert mcp_limit('fixture',1,60);
 assert not mcp_limit('fixture',1,60);
end $$;
rollback;
