-- Service role only. Keep consumed digests until grant replacement to detect replay.
alter table public.api_keys add column oauth_backing boolean not null default false;
create policy hide_connector_keys on public.api_keys as restrictive for all to authenticated,anon
 using (not oauth_backing) with check (not oauth_backing);

create table public.oauth_clients (
 id text primary key, metadata jsonb not null, created_at timestamptz not null default now()
);
create table public.oauth_consent (
 digest text primary key, owner_id uuid not null, payload jsonb not null, expires_at timestamptz default now()+interval '10 minutes'
);
create table public.oauth_grants (
 id uuid primary key default gen_random_uuid(), user_id uuid not null, client_id text not null,
 client_name text not null, redirect_host text not null, redirect_uri text not null,
 resource text not null, scopes text[] not null check(scopes <@ array['agent:read','agent:write']),
 key_id uuid unique not null references public.api_keys on delete cascade,
 created_at timestamptz not null default now(), last_used_at timestamptz,
 revoked_at timestamptz, revoked_reason text, unique(user_id,client_id)
);
create table public.oauth_tokens (
 digest text primary key, grant_id uuid not null references public.oauth_grants on delete cascade,
 kind text not null check(kind in ('code','access','refresh')), challenge text,
 expires_at timestamptz not null, used_at timestamptz, revoked_at timestamptz
);
create index oauth_grant_tokens on public.oauth_tokens(grant_id);
create table public.oauth_limits (bucket text primary key, hits integer not null, resets timestamptz not null);
create index oauth_reset on public.oauth_limits(resets);
do $$
declare t text;
begin
 foreach t in array array['oauth_clients','oauth_grants','oauth_tokens','oauth_limits','oauth_consent'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;

create function public.mcp_limit(k text, maximum integer, seconds integer) returns boolean
language plpgsql set search_path=public,pg_temp as $$
declare n integer;
begin
 delete from oauth_limits where resets<=now();
 insert into oauth_limits values(k,1,now()+make_interval(secs=>seconds))
 on conflict(bucket) do update set hits=oauth_limits.hits+1 returning hits into n;
 return n<=maximum;
end $$;

create function public.mcp_backfill(owner_id uuid) returns void language sql set search_path=public,pg_temp as $$
 insert into credit_agent_policies(key_id,allow_writes,monthly_cap)
 select id,'agent:write'=any(scopes),case when effective_billing_tier(owner_id)='dev' then 1000000 else 500 end
 from api_keys where user_id=owner_id and revoked_at is null and (expires_at is null or expires_at>now())
 on conflict(key_id) do nothing
$$;

create function public.mcp_key(payload jsonb, live boolean, backing boolean default false) returns jsonb
language plpgsql set search_path=public,pg_temp as $$
declare k api_keys;
begin
 insert into api_keys(id,user_id,key_hash,key_prefix,label,scopes,expires_at,oauth_backing)
 values(gen_random_uuid(),(payload->>'user_id')::uuid,payload->>'key_hash',payload->>'key_prefix',payload->>'label',
 array(select jsonb_array_elements_text(payload->'scopes')),(payload->>'expires_at')::timestamptz,backing) returning * into k;
 if live then perform mcp_backfill(k.user_id); end if;
 return to_jsonb(k)-'key_hash'-'user_id'-'last_used_at'-'revoked_at'-'oauth_backing';
end $$;

create function public.mcp_disconnect(gid uuid, owner_id uuid, reason text) returns void
language plpgsql set search_path=public,pg_temp as $$
declare kid uuid;
begin
 update oauth_grants set revoked_at=now(),revoked_reason=reason
 where id=gid and user_id=owner_id and revoked_at is null returning key_id into kid;
 if found then
  update api_keys set revoked_at=now() where id=kid;
  update oauth_tokens set revoked_at=now() where grant_id=gid and revoked_at is null;
 end if;
end $$;

create function public.mcp_approve(owner_id uuid,p jsonb,live boolean,maximum integer) returns boolean
language plpgsql set search_path=public,pg_temp as $$
declare g oauth_grants; kid uuid; label_in text:='Connected app: '||(p->>'name');
 s text[]:=array(select jsonb_array_elements_text(p->'scopes'));
begin
 perform pg_advisory_xact_lock(hashtextextended(owner_id::text,0));
 select * into g from oauth_grants where user_id=owner_id and client_id=p->>'client' for update;
 if (g.id is null or g.revoked_at is not null) and
 (select count(*) from oauth_grants where user_id=owner_id and revoked_at is null)>=maximum then return false; end if;
 if g.id is null then
  kid:=(mcp_key(jsonb_build_object('user_id',owner_id,'key_hash',p->>'backing','key_prefix','OAuth',
   'label',label_in,'scopes',s),live,true)->>'id')::uuid;
 else
  kid:=g.key_id;
  delete from oauth_tokens where grant_id=g.id;
  update api_keys set scopes=s,label=label_in,revoked_at=null,last_used_at=null where id=kid;
  if live then perform mcp_backfill(owner_id); end if;
 end if;
 insert into oauth_grants(user_id,client_id,client_name,redirect_host,redirect_uri,resource,scopes,key_id)
 values(owner_id,p->>'client',p->>'name',p->>'host',p->>'redirect',p->>'resource',s,kid)
 on conflict(user_id,client_id) do update set client_name=excluded.client_name,redirect_host=excluded.redirect_host,
 redirect_uri=excluded.redirect_uri,resource=excluded.resource,scopes=s,created_at=now(),last_used_at=null,
 revoked_at=null,revoked_reason=null returning * into g;
 insert into oauth_tokens(digest,grant_id,kind,challenge,expires_at)
 values(p->>'code',g.id,'code',p->>'challenge',now()+interval '60 seconds');
 return true;
end $$;

-- Serialize exchange, replacement and revocation on the same grant. Re-read
-- the token after locking. Return errors as values so replay revocation commits.
create function public.mcp_exchange(p jsonb) returns jsonb language plpgsql set search_path=public,pg_temp as $$
declare g oauth_grants; t oauth_tokens;
begin
 select * into g from oauth_grants where id=(select grant_id from oauth_tokens where digest=p->>'digest')
 and client_id=p->>'client' and revoked_at is null for update;
 if not found then return null; end if;
 select * into t from oauth_tokens where digest=p->>'digest' and grant_id=g.id and revoked_at is null;
 if not found then return null; end if;
 if p->>'kind'='revoke' then
  if t.kind='refresh' then perform mcp_disconnect(g.id,g.user_id,'client');
  elsif t.kind='access' then update oauth_tokens set revoked_at=now() where digest=t.digest; end if;
  return null;
 end if;
 if t.kind is distinct from p->>'kind' or t.kind='access' then return null; end if;
 if t.used_at is not null then
  perform mcp_disconnect(g.id,g.user_id,t.kind||'_replay'); return null;
 end if;
 if t.expires_at<=now() or g.resource is distinct from p->>'resource' or
 (t.kind='code' and (g.redirect_uri is distinct from p->>'redirect' or t.challenge is distinct from p->>'challenge'))
 then return null; end if;
 if p ? 'scope' and not (array(select jsonb_array_elements_text(p->'scope')) @> g.scopes and
 array(select jsonb_array_elements_text(p->'scope')) <@ g.scopes) then return jsonb_build_object('error','invalid_scope'); end if;
 update oauth_tokens set used_at=now() where digest=t.digest;
 insert into oauth_tokens(digest,grant_id,kind,expires_at) values
 (p->>'access',g.id,'access',now()+make_interval(secs=>(p->>'ttl')::int)),
 (p->>'refresh',g.id,'refresh',now()+interval '30 days');
 return jsonb_build_object('scope',array_to_string(g.scopes,' '));
end $$;

create function public.mcp_validate(digest_in text,resources text[]) returns jsonb
language plpgsql set search_path=public,pg_temp as $$
declare g oauth_grants;
begin
 select a.* into g from oauth_grants a join oauth_tokens t on t.grant_id=a.id
 join api_keys k on k.id=a.key_id and k.user_id=a.user_id
 where t.digest=digest_in and t.kind='access' and t.expires_at>now() and t.revoked_at is null
 and a.resource=any(resources) and a.revoked_at is null and k.revoked_at is null and k.oauth_backing
 for update of a;
 if not found then return null; end if;
 update oauth_grants set last_used_at=now() where id=g.id;
 update api_keys set last_used_at=now() where id=g.key_id;
 return jsonb_build_object('keyId',g.key_id,'userId',g.user_id,'grantId',g.id,'scopes',g.scopes);
end $$;

create function public.mcp_prune() returns void language plpgsql set search_path=public,pg_temp as $$
begin
 delete from oauth_consent where expires_at<=now();
 delete from oauth_clients c where created_at<=now()-interval '24 hours'
 and not exists(select from oauth_grants where client_id=c.id);
 delete from oauth_tokens where kind='access' and expires_at<=now();
end $$;
do $$
declare f regprocedure;
begin
 for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
 and proname in ('mcp_limit','mcp_key','mcp_backfill','mcp_approve','mcp_disconnect','mcp_validate','mcp_exchange','mcp_prune') loop
  execute format('revoke execute on function %s from public,anon,authenticated',f);
  execute format('grant execute on function %s to service_role',f);
 end loop;
end $$;
