# Sign in with ScholarCal for MCP

This is an operator checklist for after approval and independent security review. The server switch is `MCP_OAUTH_ENABLED=true`. Missing or any other value keeps hosted MCP in API-key mode.

## Before turning it on

1. Check the [Claude authentication guide](https://claude.com/docs/connectors/building/authentication), [review criteria](https://claude.com/docs/connectors/building/review-criteria), [connector submission](https://claude.com/docs/connectors/building/submission) and [plugin checklist](https://claude.com/docs/plugins/pre-submission-checklist) again. Confirm the redirect host, registration and token requirements.
2. In a disposable environment after migration approval, use a synthetic Free owner, run `supabase/tests/mcp_oauth.sql` with assertions enabled and verify that other owners and anonymous clients cannot read grants or change limits. Include concurrent refresh and disconnect requests. Resolve any failure before rollout. Check token latency against the 2 s p95 target, including cold metadata lookups.
3. Check both web origins preserve sign-in callbacks. Verify Vercel overwrites the client IP header `x-vercel-forwarded-for`. Missing values share a bucket. Keep authorization headers, form bodies, query strings, callback URLs and response bodies out of traces and logs.
4. With the app switch off, manually apply and record `20261231010000_mcp_oauth.sql` once. Verify the legacy key flow and 401. The migration creates no policies for existing owners automatically because the live owner list comes from server configuration.
5. When live credits are enabled, run `node scripts/mcp-oauth-backfill.mjs` in a trusted maintenance process with the switch enabled for that process, the existing live-credit settings and injected Supabase server configuration. Verify counts. This is safe to repeat and preserves customized policies. Repeat for keys created during cutover. Arrange hourly service-role calls to `public.mcp_prune()` to clean up even when there is no traffic. Registration and DCR resolution also prune on demand.
6. Enable the web switch for all plans. Check both apex and www resource documents, the issuer document and 401 challenge. Confirm API keys still work. Verify real client IP limits and 429 responses. Watch error rates without recording credentials.

## Acceptance after approval

- In Claude, add a custom connector with URL `https://scholarcal.com/api/mcp`. Connect, check the callback host, deny, then retry with Read only. Read the test calendar, verify a write is denied and check that Settings → API Keys shows the correct scope. Reconnect with writes and check an approved disposable event, credit policy and last use.
- In Claude Code run `claude mcp add --transport http scholarcal https://scholarcal.com/api/mcp`, open `/mcp` and authenticate. Check the loopback warning and return port. Repeat after access expiry. Disconnect and confirm the next call gives 401. Confirm a separate API key remains usable.
- Before releasing the plugin, repeat the Claude Code stream-json mcp_status disclosure check in isolation with disposable credentials. Suppress raw output. Report only whether a credential was exposed. Hold release if it was. Ethan handles directory submission separately.

## Rollback

Turn off the web switch everywhere. Allow five minutes for discovery caches. Confirm legacy responses and keys. Keep the additive schema. The switch blocks connector access but does not invalidate stored tokens or undo credit policies. Before re-enabling after an incident, revoke affected grants through `mcp_disconnect` and review any newly granted spending permissions. Never remove user-customized policies in bulk.

## UI fixtures

These are isolated component renders with synthetic data.

| Screen | Desktop | Phone |
| --- | --- | --- |
| Consent | [1440 px](mcp-oauth/consent-1440.png) | [390 px](mcp-oauth/consent-390.png) |
| Connected apps | [1440 px](mcp-oauth/apps-1440.png) | [390 px](mcp-oauth/apps-390.png) |

## Disposable database regression check

Use two empty local Supabase Postgres instances. Disable scheduled jobs and keep the
databases isolated. With the bare Supabase Postgres 17.11.0.004 image, supply the
Storage service's missing table as supabase_admin before running migrations:

```sql
create table storage.buckets (
  id text primary key, name text, public boolean,
  file_size_limit bigint, allowed_mime_types text[]
);
grant all on storage.buckets to postgres;
```

Run the migration files as postgres in filename order with psql ON_ERROR_STOP.
On the first instance apply all migrations, then insert a synthetic Free auth.users
row with a random UUID. On the second, stop immediately before 20261231010000,
run the following fixture once, then apply 20261231010000.

```sql
insert into auth.users(id,email) values ('00000000-0000-4000-8000-000000000001','one@example.invalid'),('00000000-0000-4000-8000-000000000002','two@example.invalid');
insert into api_keys(user_id,label,key_hash,key_prefix,scopes,expires_at,revoked_at)
select id,n,n,'fixture',case when n='read' then array['agent:read'] else array['agent:read','agent:write'] end,
case when n='expired' then now()-interval '1 day' end,case when n='revoked' then now() end
from (select id,email from auth.users where email in ('one@example.invalid','two@example.invalid')) users cross join unnest(array['read','write','custom','expired','revoked','other']) n
where (email='two@example.invalid')=(n='other');
insert into credit_agent_policies select id,false,17 from api_keys where label='custom' and user_id='00000000-0000-4000-8000-000000000001';
```

Run supabase/tests/mcp_oauth.sql on both as supabase_admin. It rolls back.
On the second database check the policies before and after calling the RPC twice:

```sql
set role service_role;
select label,allow_writes,monthly_cap from api_keys left join credit_agent_policies on key_id=id;
select mcp_backfill('00000000-0000-4000-8000-000000000001');
select mcp_backfill('00000000-0000-4000-8000-000000000001');
select label,allow_writes,monthly_cap from api_keys left join credit_agent_policies on key_id=id;
reset role;
```

Only read and write gain policies (500 each, writes enabled only for write).
Custom stays at 17 with writes off. Expired, revoked and other stay without policies.
Missing policies previously blocked metered calls. Backfill enables spending up to
the new per-key cap, subject to wallet limits. It adds no wallet credits.

For the route test, expose standalone PostgREST on the second fixture **only on
127.0.0.1:54936**, with public schema and service_role as the default role.
This bypasses the gateway for the disposable test. Never use a shared database.
Run `MCP_DISPOSABLE_DB=1 npx vitest run lib/mcpOAuth/database.test.ts`.
The test supplies synthetic sessions, calls the page and route handlers in process,
and sends database requests through PostgREST. It creates persistent fixture rows.
Destroy both fixtures and the local endpoint after testing.
