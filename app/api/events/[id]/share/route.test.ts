import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'

const store = vi.hoisted(() => {
  const tables: Record<string, Record<string, unknown>[]> = {
    user_events: [{ id: 'work', user_id: 'owner', title: 'Studio',
      description: 'secret', start_time: '2026-12-17T15:00:00Z', end_time: '2026-12-17T16:00:00Z' }],
    event_share_links: [], contact_connections: [],
  }
  const db = {
    from(name: string) {
      const filters: Record<string, unknown> = {}
      const matches = (row: Record<string, unknown>) => Object.keys(filters).every(k => filters[k] === row[k])
      return {
        select() { return this },
        eq(key: string, value: unknown) { filters[key] = value; return this },
        or(query: string) { expect(query).toContain('user_a_id.eq.owner,user_b_id.eq.viewer'); return this },
        limit() { return { data: tables[name].filter(matches) } },
        maybeSingle() { return { data: tables[name].find(matches) } },
        insert(row: Record<string, unknown>) { tables[name].push(row); return { error: null } },
        delete() {
          return { eq: (k: string, v: unknown) => ({ eq: (key: string, value: unknown) => {
            tables[name] = tables[name].filter(r => r[k] !== v || r[key] !== value)
            return { error: null }
          } }) }
        },
      }
    },
  }
  return { tables, db, user: { id: 'viewer' } }
})
vi.mock('@/lib/auth/requestAuth', () => ({ authenticateRequest: () => ({ user: store.user, supabase: store.db }) }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => store.db }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => store.db }))
vi.mock('@/lib/supabase/server', () => ({ createClient: () => { throw Error('unexpected auth') } }))
import { POST, DELETE } from './route'
import { GET } from '../ical/route'
import { POST as add } from '../../../shared-event/[token]/route'

it('checks ownership, contact access, note consent, ICS binding and revocation end to end', async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'placeholder'
  const ctx = { params: { id: 'work' } }
  const req = () => new Request('http://localhost', { method: 'POST', body: '{"includeNotes":false}' })
  expect((await POST(req(), ctx)).status).toBe(403)
  store.user.id = 'owner'
  const { path } = await (await POST(req(), ctx)).json()
  const token = path.split('/').pop()
  expect(JSON.stringify(store.tables.event_share_links)).not.toContain(token)
  const download = (id = 'work') => GET(new Request('http://localhost/?share=' + token), { params: { id } })
  expect((await download('other')).status).toBe(404)
  const ics = await (await download()).text()
  expect(ics).toContain('SUMMARY:Studio')
  expect(ics).not.toContain('secret')
  expect(ics).toMatch(/\r?\nDTSTAMP:\d{8}T\d{6}Z\r?\n/)
  store.user.id = 'viewer'
  const copy = () => add(req(), { params: { token } })
  expect((await copy()).status).toBe(403)
  await DELETE(req(), ctx)
  store.tables.contact_connections.push({ status: 'active' })
  expect((await copy()).status).toBe(200)
  expect(store.tables.user_events[1]).toMatchObject({ user_id: 'viewer', description: null })
  store.user.id = 'owner'
  await DELETE(req(), ctx)
  expect((await download()).status).toBe(404)
  expect((await copy()).status).toBe(404)
})

it('passes text and a URL to both share sheets and suppresses analytics', () => {
  const source = (file: string) => readFileSync(file, 'utf8')
  expect(source('mobile/src/lib/native.ts')).toContain('Share.share({ title: event.title, text, url')
  expect(source('src/components/calendar/EventShareButton.tsx')).toContain('navigator.share({ title: event.title, text, url')
  for (const dialog of ['EventDetailsDialog', 'calendar/NewEventModal']) {
    expect(source('src/components/' + dialog + '.tsx')).toContain('<EventShareButton')
  }
  for (const file of ['middleware.ts', 'src/components/telemetry/Telemetry.tsx']) {
    expect(source(file)).toContain("pathname.startsWith('/shared-event/')")
  }
})
