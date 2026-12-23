import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb, USERS, allUsers } from '@/lib/organizations/coreFakeDb.testutil'

const state = vi.hoisted(() => ({ db: null as unknown, key: null as null | { userId: string; scopes: string[] } }))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.db }))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: vi.fn(async () => state.key),
  requireScope: (scopes: string[], scope: string) => scopes.includes(scope),
}))

import { GET, POST } from './route'
import { POST as invite } from './[id]/members/route'

const { ethan, fran, mallory } = USERS
let db: FakeDb

const headers = { Authorization: 'Bearer sc-test', 'Content-Type': 'application/json' }
const req = (method: string, body?: unknown) => new Request('https://scholarcal.com/api/public/v1/organizations', {
  method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const key = (userId: string, scopes = ['agent:read', 'agent:write']) => { state.key = { userId, scopes } }
const p = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  db = new FakeDb({}, allUsers())
  state.db = db
  state.key = null
})

describe('public /api/public/v1/organizations (ORG-010)', () => {
  it('TC-ORG-010-01: 401 without a key, 403 without the scope', async () => {
    expect((await GET(req('GET'))).status).toBe(401)
    key(ethan.id, ['agent:read'])
    expect((await POST(req('POST', { name: 'X' }))).status).toBe(403)
    key(ethan.id, ['agent:write'])
    expect((await GET(req('GET'))).status).toBe(403)
  })

  it('TC-ORG-010-02: create is idempotent by name; list is filtered by the key owner', async () => {
    key(ethan.id)
    const first = await POST(req('POST', { name: 'Xynprize' }))
    expect(first.status).toBe(201)
    const org = (await first.json()).data
    const again = await POST(req('POST', { name: 'xynprize' }))
    expect(again.status).toBe(200)
    expect((await again.json()).data.id).toBe(org.id)
    expect(db.rows('organizations')).toHaveLength(1)

    expect((await (await GET(req('GET'))).json()).data.map((o: { id: string }) => o.id)).toEqual([org.id])
    key(mallory.id)
    expect((await (await GET(req('GET'))).json()).data).toEqual([])
  })

  it('TC-ORG-010-03: invite by email notifies in-app + push; other users\' keys cannot invite', async () => {
    key(ethan.id)
    const org = (await (await POST(req('POST', { name: 'Xynprize' }))).json()).data
    key(mallory.id)
    expect((await invite(req('POST', { email: fran.email }), p(org.id))).status).toBe(404)
    key(ethan.id)
    const res = await invite(req('POST', { email: fran.email, role: 'member' }), p(org.id))
    expect(res.status).toBe(201)
    expect((await res.json()).member).toMatchObject({ user_id: fran.id, pending: true })
    expect(db.rows('notification_queue').map(r => r.channel).sort()).toEqual(['in_app', 'push'])
    const missing = await invite(req('POST', { email: 'ghost@example.com' }), p(org.id))
    expect(missing.status).toBe(201)
    expect((await missing.json()).member.user_id).toBeNull()
  })

  it('TC-ORG-010-04: invite needs agent:write', async () => {
    key(ethan.id)
    const org = (await (await POST(req('POST', { name: 'Xynprize' }))).json()).data
    key(ethan.id, ['agent:read'])
    expect((await invite(req('POST', { email: fran.email }), p(org.id))).status).toBe(403)
    expect(db.rows('organization_members')).toHaveLength(1)
  })
})

vi.mock('@/lib/organizations/invitationEmail', () => ({ sendInvitationEmail: vi.fn(async () => undefined) }))
