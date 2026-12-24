import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'

it('NTF-027: rotation preserves the row and disables only stale installation or matching legacy tokens', async () => {
  const pg = new PGlite()
  try {
    const owner = '11111111-1111-4111-8111-111111111111'
    const other = '22222222-2222-4222-8222-222222222222'
    const phone = '33333333-3333-4333-8333-333333333333'
    await pg.exec(`
      create schema auth;
      create function auth.uid() returns uuid language sql as $$ select '${owner}'::uuid $$;
      create table notification_subscriptions(
        id uuid primary key default gen_random_uuid(), user_id uuid, channel text default 'mobile_push',
        provider text default 'apns', endpoint text, installation_id uuid, device_label text,
        enabled boolean default true, updated_at timestamptz default now(), unique(user_id, endpoint));
      insert into notification_subscriptions(user_id, endpoint, installation_id, device_label) values
        ('${owner}', 'legacy', null, 'ios'), ('${owner}', 'different', null, 'tablet'),
        ('${other}', 'other-account', null, 'ios'), ('${owner}', 'other-phone', '${other}', 'ios'),
        ('${owner}', 'duplicate', '${phone}', 'old label'), ('${owner}', 'current', null, 'ios');
    `)
    // Exercise only the function definition against this disposable fixture.
    const sql = readFileSync('supabase/migrations/20261224120000_register_apns_installation.sql', 'utf8')
    await pg.exec(sql.split('revoke all')[0])
    const register = (token: string) => pg.query('select id from register_apns_installation($1,$2,$3,true)', [phone, token, 'ios'])
    const first = await register('current')
    expect((await register('rotated')).rows).toEqual(first.rows)
    const enabled = await pg.query<{ endpoint: string }>('select endpoint from notification_subscriptions where enabled order by endpoint')
    expect(enabled.rows.map(row => row.endpoint)).toEqual(['different', 'other-account', 'other-phone', 'rotated'])
  } finally {
    await pg.close()
  }
}, 15000)
