import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import pg from 'pg'

const connectionString = process.env.CALENDAR_BASELINE_TEST_DATABASE_URL
if (!connectionString) throw new Error('CALENDAR_BASELINE_TEST_DATABASE_URL is required')
const target = new URL(connectionString)
if (!['127.0.0.1','localhost','[::1]'].includes(target.hostname) || !/^\/(baseline_test|scholarcal_baseline_test_[\w]+)$/.test(target.pathname)) {
  throw new Error('Baseline tests require an explicitly named disposable loopback database')
}
const files = readdirSync('supabase/migrations').filter(name => /^\d+_.+\.sql$/.test(name)).sort()
const baselineFile = files.find(name => name.endsWith('_scholarcal_schema_baseline.sql'))
assert.ok(baselineFile)
const baseline = readFileSync(resolve('supabase/migrations',baselineFile),'utf8')
const client = new pg.Client({ connectionString })
await client.connect()
try {
  // The preceding SQL fixture restored the canonical schema. Simulate the live
  // project's five ledger records and insert synthetic rows with triggers off.
  await client.query(`CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations(version text PRIMARY KEY);
    SET session_replication_role=replica;
    INSERT INTO auth.users(id,email) VALUES('11111111-1111-4111-8111-111111111111','stage@example.invalid');
    INSERT INTO public.user_events(id,user_id,title,start_time,end_time,status) VALUES('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','Synthetic baseline event','2026-10-20T14:00Z','2026-10-20T15:00Z','confirmed');
    INSERT INTO public.calendar_integrations(user_id,provider,status,access_token,refresh_token) VALUES('11111111-1111-4111-8111-111111111111','google','active','synthetic-access','synthetic-refresh');
    SET session_replication_role=origin;`)
  // Only migrations that predate the baseline are part of the live ledger the
  // baseline adopts; later forward migrations are applied after it.
  const ledgerFiles = files.filter(name => name < baselineFile)
  for (const file of ledgerFiles) {
    await client.query('INSERT INTO supabase_migrations.schema_migrations(version) VALUES($1)',[file.split('_')[0]])
  }
  const recorded = (await client.query('SELECT version FROM supabase_migrations.schema_migrations')).rows.map(row=>row.version)
  assert.deepEqual(files.filter(name=>name<=baselineFile && !recorded.includes(name.split('_')[0])),[baselineFile])
  const dataHash = async () => (await client.query(`SELECT md5(jsonb_build_object(
    'events',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM public.user_events e),
    'connections',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM public.calendar_integrations c)
    ,'feature_policy',(SELECT jsonb_agg(to_jsonb(p) ORDER BY billing_tier,feature) FROM public.feature_policy p)
  )::text) AS hash`)).rows[0].hash
  const before = await dataHash()
  await client.query('BEGIN')
  await client.query(baseline)
  await client.query('INSERT INTO supabase_migrations.schema_migrations(version) VALUES($1)',[baselineFile.split('_')[0]])
  await client.query('COMMIT')
  assert.equal(await dataHash(),before,'Baseline adoption must preserve events and credentials')
  assert.equal((await client.query('SELECT count(*)::int AS count FROM supabase_migrations.schema_migrations')).rows[0].count,ledgerFiles.length+1)
  for (const change of [
    'ALTER TABLE public.user_events ADD COLUMN unexpected_baseline_column text',
    'GRANT SELECT ON public.campaign_offers TO anon',
  ]) {
    await client.query('BEGIN')
    try {
      await client.query(change)
      await assert.rejects(client.query(baseline),error=>error.code==='P0001' && error.message.startsWith('ScholarCal baseline mismatch'))
    } finally { await client.query('ROLLBACK') }
  }
  await client.query(baseline)
  assert.equal(await dataHash(),before)
  console.log('PASS: only baseline pending, event/token preservation, ledger adoption, schema drift rejection, grant drift rejection, repeat no-op')
} finally { await client.end() }
