import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import { describe, expect, it, vi } from 'vitest'
import { deliverSurface, surfaceKey } from './iosSurface'
import { countdownStarter } from './liveActivityDispatch'
import { liveActivityUpdatePayload } from './liveActivity'

const now = Date.UTC(2026, 11, 20)
const starts = now + 900000
const payload = { kind: 'event_reminder', title: 'Class', event_id: 'event', start_time: new Date(starts).toISOString(), offset_minutes: 15 }
const row = { user_id: 'u', title: 'Class', body: 'Soon', payload }
const phone = { provider: 'apns', endpoint: 'device', installation_id: 'phone' }
const ok = { success: true, provider_message_id: null, error: null }

function store(token?: string) {
  const claims = new Set<string>()
  const writes: string[] = []
  return { writes, from(table: string) {
    let inserted = true
    const chain: any = {
      select: () => chain, eq: () => chain, order: () => chain,
      limit: async () => ({ data: token ? [{ token }] : [] }),
      maybeSingle: async () => ({ data: null }),
      upsert(value: any) {
        writes.push(table)
        if (table === 'ios_surface_claims') {
          const key = JSON.stringify(value)
          inserted = !claims.has(key)
          claims.add(key)
        }
        return chain
      },
      then(resolve: any) { resolve({ data: inserted ? [{ id: 's' }] : [] }) },
    }
    return chain
  } }
}

describe('one visible iOS delivery', () => {
  it('enforces per-phone reservations and clears pre-cutover duplicate retries', async () => {
    const pg = new PGlite()
    try {
      await pg.exec(`
        create role anon; create role authenticated; create role service_role;
        create schema auth; create table auth.users(id uuid primary key);
        insert into auth.users values ('00000000-0000-4000-8000-000000000001');
        create table notification_subscriptions(id uuid);
        create table live_activity_tokens(id uuid);
        create table live_activity_sessions(start_pending_tokens text[]);
        insert into live_activity_sessions values (array['old']);
      `)
      await pg.exec(readFileSync(join(__dirname, '../../migrations/20261220231000_ios_surfaces.sql'), 'utf8'))
      const result = await pg.query(`insert into ios_surface_claims(user_id,phone,event_key)
        select id, phone, 'event' from auth.users cross join (values ('a'),('a'),('b')) p(phone)
        on conflict (user_id,phone,event_key) do nothing returning phone`)
      expect(result.rows).toHaveLength(2)
      expect((await pg.query('select start_pending_tokens from live_activity_sessions')).rows)
        .toEqual([{ start_pending_tokens: [] }])
    } finally { await pg.close() }
  }, 15000)

  it.each(['started', 'failed', 'missing', 'throws'])('countdown %s across simultaneous workers', async mode => {
    const db = store(mode === 'missing' ? undefined : 'live')
    const send = vi.fn(async () => {
      if (mode === 'throws') throw Error('offline')
      return { ok: mode === 'started' }
    })
    const alert = vi.fn(async () => ok)
    const results = await Promise.all(['node', 'edge'].map(job => {
      const key = surfaceKey(job, payload)
      return deliverSurface(db, 'u', phone, key, alert, countdownStarter(db, send, row, now, key))
    }))
    expect(results.every(r => r.success)).toBe(true)
    expect(send).toHaveBeenCalledTimes(mode === 'missing' ? 0 : 1)
    expect(alert).toHaveBeenCalledTimes(mode === 'started' ? 0 : 1)
    expect(db.writes.filter(t => t === 'live_activity_sessions')).toHaveLength(mode === 'missing' ? 0 : 1)
  })

  it.each(['paired_clash', 'a2a_reschedule', 'a2a_scheduling_update', 'agent_approval'])('%s retries once per phone', async kind => {
    const db = store()
    const alert = vi.fn(async () => ok)
    for (const job of ['one', 'two']) for (const installation_id of ['a', 'b']) {
      await deliverSurface(db, 'u', { ...phone, installation_id }, surfaceKey(job, { kind, moveId: 'm', approval_id: 'a' }), alert)
    }
    expect(alert).toHaveBeenCalledTimes(2)
  })

  it('does not alert on progress updates', () => {
    const { aps } = liveActivityUpdatePayload({ eventId: 'event', title: 'Class', starts }, now)
    expect(aps).not.toHaveProperty('alert')
    expect(aps).not.toHaveProperty('sound')
  })
})
