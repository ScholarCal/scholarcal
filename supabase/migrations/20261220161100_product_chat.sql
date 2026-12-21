-- MKT-001. Clone the knowledge layout, including its generated English tsvector,
-- without inheriting private rows, foreign keys or private retrieval policies.
create table if not exists public.product_knowledge_chunks (
  like public.knowledge_chunks including defaults including generated,
  primary key(source_id,chunk_index),
  constraint product_namespace check (user_id is null and source_type='product')
);
alter table public.product_knowledge_chunks alter column user_id drop not null;
create index if not exists product_hnsw on public.product_knowledge_chunks using hnsw(embedding vector_cosine_ops);
create index if not exists product_terms on public.product_knowledge_chunks using gin(content_tsv);
create table if not exists public.product_corpus (
  name text primary key check(name='public'), version text not null
);
create or replace function public.publish_product(p_version text,p_rows jsonb)
returns void language plpgsql set search_path=public,extensions as $$
begin
  lock table product_knowledge_chunks in share row exclusive mode;
  if jsonb_array_length(p_rows)=0 then raise exception 'Empty corpus'; end if;
  delete from product_knowledge_chunks k where not exists(
    select from jsonb_array_elements(p_rows) r where r->>'source_id'=k.source_id
      and (r->>'chunk_index')::int=k.chunk_index and r->>'content_hash'=k.content_hash);
  insert into product_knowledge_chunks(source_type,source_id,chunk_index,content,content_hash,metadata,embedding,embedded_at)
    select 'product',r->>'source_id',(r->>'chunk_index')::int,r->>'content',r->>'content_hash',
      r->'metadata',(r->>'embedding')::vector,now() from jsonb_array_elements(p_rows) r
    where r ? 'embedding' on conflict(source_id,chunk_index) do nothing;
  if (select count(*) from product_knowledge_chunks)<>jsonb_array_length(p_rows) then
    raise exception 'Stale manifest, retry';
  end if;
  insert into product_corpus values('public',p_version) on conflict(name) do update set version=excluded.version;
end $$;

create or replace function public.search_scholarcal_product(p_query text,p_embedding vector)
returns table(source_type text,source_id text,chunk_index integer,content text,metadata jsonb,score double precision)
language sql stable set search_path=public,extensions as $$
  with q as (select websearch_to_tsquery('english',left(p_query,500)) as terms),
  semantic as (
    select k.id,1-(k.embedding <=> p_embedding) as similarity from product_knowledge_chunks k
    where p_embedding is not null order by k.embedding <=> p_embedding limit 18
  ), lexical as (
    select k.id,ts_rank_cd(k.content_tsv,q.terms) as relevance from product_knowledge_chunks k,q
    where k.content_tsv @@ q.terms order by relevance desc limit 18
  )
  select k.source_type,k.source_id,k.chunk_index,k.content,k.metadata,
    coalesce(s.similarity,0)+least(coalesce(l.relevance,0),0.4) as score
  from semantic s full join lexical l using(id) join product_knowledge_chunks k using(id)
  where k.source_type='product' and k.user_id is null and (l.id is not null or s.similarity>=0.28)
  order by score desc limit 12
$$;

-- MKT-002..004. All operations are scoped by the server. An opaque lease
-- controls message posting even when two clients share the same owner key.
create table if not exists public.site_threads (
 id uuid primary key default gen_random_uuid(), actor text not null unique,
 user_id uuid references auth.users on delete cascade, visitor_hash text,
 email text, messages jsonb not null default '[]', ticket text references public.support_tickets(ref),
 state text not null default 'idle' check(state in ('idle','thinking','waiting','claimed','ticket')),
 lease uuid, holder text, deadline timestamptz, tools int not null default 0,
 tokens int not null default 0, expires_at timestamptz not null default now()+interval '30 days',
 check(num_nonnulls(user_id,visitor_hash)=1)
);
create index if not exists site_pending on public.site_threads(state,deadline);
create table if not exists public.site_usage (
 id uuid primary key default gen_random_uuid(), conversation_id uuid not null,
 created_at timestamptz default now(), usage jsonb not null
);
alter table public.product_knowledge_chunks enable row level security;
alter table public.product_corpus enable row level security;
alter table public.site_threads enable row level security;
alter table public.site_usage enable row level security;
revoke all on public.product_knowledge_chunks,public.product_corpus,public.site_threads,public.site_usage from public,anon,authenticated;
grant all on public.product_knowledge_chunks,public.product_corpus,public.site_threads,public.site_usage to service_role;

create or replace function public.site_step(p_id uuid,p_op text,p_args jsonb)
returns jsonb language plpgsql set search_path=public as $$
declare
 t site_threads; entry jsonb; answer text; token uuid; owner jsonb;
begin
 select * into t from site_threads where id=p_id and expires_at>now() for update;
 if not found then return null; end if;
 owner:=jsonb_strip_nulls(jsonb_build_object('user_id',t.user_id,'visitor_hash',t.visitor_hash));
 if p_op='turn' then
   if t.state='thinking' and t.deadline>now() then return null; end if;
   entry:=jsonb_build_object('role','visitor','text',p_args->>'text');
   t.email:=coalesce(p_args->>'email',t.email);
   if t.state='idle' or t.state='thinking' then
     t.state:='thinking'; t.deadline:=now()+interval '60 seconds'; t.lease:=gen_random_uuid();
   elsif t.state='ticket' then
     if support_post(owner,t.ticket,case when t.user_id is null then 'visitor' else 'user' end,p_args->>'text',null) is null then
       t.state:='thinking'; t.deadline:=now()+interval '60 seconds'; t.lease:=gen_random_uuid(); t.ticket:=null;
     end if;
   end if;
 elsif p_op='claim' then
   if not ((t.state='waiting' and t.deadline>now()) or
     (t.state='claimed' and (t.deadline<=now() or (t.holder='hosted' and p_args->>'holder'='owner')))) then return null; end if;
   t.lease:=gen_random_uuid(); t.holder:=p_args->>'holder'; t.state:='claimed';
   t.deadline:=now()+interval '60 seconds';
   answer:='A live ScholarCal agent joined';
 elsif p_op='expire' then
   if t.state not in ('waiting','claimed','thinking') or t.deadline>now() then return null; end if;
   p_op:='ticket';
 else
   token:=(p_args->>'lease')::uuid;
   if token is null or t.lease is distinct from token or t.deadline<=now() then return null; end if;
   if p_op='budget' then
     t.tools:=t.tools+coalesce((p_args->>'tools')::int,0);
     t.tokens:=t.tokens+coalesce((p_args->>'tokens')::int,0);
     if t.tools>32 or t.tokens>64000 then return null; end if;
   elsif p_op='escalate' and t.state='thinking' then
     t.lease:=null; t.state:='waiting'; t.deadline:=now()+interval '60 seconds';
     answer:='I’m checking this with a live ScholarCal agent.';
   elsif p_op in ('reply','finish','release') then
     -- Do not silently close a handoff if another question arrived during inference.
     if p_op='finish' and (p_args->>'expected')::int < jsonb_array_length(t.messages) then return null; end if;
     if p_op='reply' then t.deadline:=now()+interval '60 seconds';
     else t.state:='idle'; t.lease:=null; t.holder:=null; t.deadline:=null; end if;
     if p_args ? 'entry' then entry:=p_args->'entry'; end if;
   elsif p_op<>'ticket' then return null;
   end if;
 end if;
 if p_op='ticket' then
   select string_agg(m->>'text',E'\n' order by n) into answer
     from jsonb_array_elements(t.messages) with ordinality x(m,n) where m->>'role'='visitor';
   t.ticket:=support_post(owner||jsonb_build_object('kind','question','source','site_chat',
      'conversation_id',t.id,'email',t.email,'subject',left(coalesce(answer,'Chat question'),120)),
      null,case when t.user_id is null then 'visitor' else 'user' end,right(coalesce(answer,'Chat question'),7900),null);
   t.state:='ticket'; t.lease:=null; t.holder:=null; t.deadline:=null;
   answer:='I''ve opened ticket '||t.ticket||'. An agent is working on it.';
 end if;
 if answer is not null then entry:=jsonb_build_object('role','agent','text',answer); end if;
 if entry is not null then t.messages:=t.messages||jsonb_build_array(entry||jsonb_build_object('at',clock_timestamp())); end if;
 update site_threads set state=t.state,messages=t.messages,email=t.email,lease=t.lease,
   holder=t.holder,deadline=t.deadline,ticket=t.ticket,tokens=t.tokens,tools=t.tools where id=t.id;
 return to_jsonb(t);
end $$;
revoke all on function public.site_step(uuid,text,jsonb),public.search_scholarcal_product(text,vector),public.publish_product(text,jsonb) from public,anon,authenticated;
grant execute on function public.site_step(uuid,text,jsonb),public.search_scholarcal_product(text,vector),public.publish_product(text,jsonb) to service_role;
