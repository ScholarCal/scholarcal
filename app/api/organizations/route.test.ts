import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb, USERS, allUsers } from '@/lib/organizations/coreFakeDb.testutil'

const state = vi.hoisted(() => ({ db: null as unknown, userId: null as string | null }))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.db }))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: vi.fn(async () => (state.userId ? { user: { id: state.userId }, supabase: state.db, authMode: 'cookie', scopes: [] } : null)),
}))

import { GET as listOrgs, POST as createOrg } from './route'
import { GET as getOrg, PATCH as patchOrg, DELETE as deleteOrg } from './[id]/route'
import { POST as manage } from './[id]/invitations/route'
import { POST as respond } from './respond/route'
import { sendInvitationEmail } from '@/lib/organizations/invitationEmail'
import { POST as invite } from './[id]/members/route'
import { PATCH as changeRole, DELETE as removeMember } from './[id]/members/[userId]/route'
import { POST as accept } from './[id]/accept/route'
import { POST as decline } from './[id]/decline/route'
import { GET as listCalendars, POST as attachCalendar } from './[id]/calendars/route'

const { ethan, fran, sam, mallory } = USERS
const CAL = '33333333-3333-4333-8333-333333333333'
let db: FakeDb

const as = (userId: string | null) => { state.userId = userId }
const req = (method: string, body?: unknown) => new Request('https://scholarcal.com/api/organizations', {
  method,
  headers: { 'Content-Type': 'application/json' },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
})
const p = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) })

async function createAs(userId: string, name = 'Xynprize'): Promise<string> {
  as(userId)
  const res = await createOrg(req('POST', { name }))
  expect(res.status).toBe(201)
  return (await res.json()).organization.id
}

beforeEach(() => {
  db = new FakeDb({}, allUsers())
  state.db = db
  state.userId = null
})

describe('session /api/organizations (ORG-002)', () => {
  it('TC-ORG-002-R01: 401 without a session', async () => {
    expect((await listOrgs(req('GET'))).status).toBe(401)
    expect((await createOrg(req('POST', { name: 'X' }))).status).toBe(401)
  })

  it('TC-ORG-002-R02: create + list + get; outsiders get 404', async () => {
    const id = await createAs(ethan.id)
    as(ethan.id)
    const list = await (await listOrgs(req('GET'))).json()
    expect(list.organizations).toEqual([expect.objectContaining({ id, role: 'owner', pending: false })])
    as(mallory.id)
    expect((await (await listOrgs(req('GET'))).json()).organizations).toEqual([])
    expect((await getOrg(req('GET'), p({ id }))).status).toBe(404)
    expect((await patchOrg(req('PATCH', { name: 'Mine now' }), p({ id }))).status).toBe(404)
    expect((await deleteOrg(req('DELETE'), p({ id }))).status).toBe(404)
  })

  it('TC-ORG-002-R03: invite -> pending -> accept; invitee notified in-app + push', async () => {
    const id = await createAs(ethan.id)
    as(ethan.id)
    const res = await invite(req('POST', { email: fran.email }), p({ id }))
    expect(res.status).toBe(201)
    expect(db.rows('notification_queue').map(r => r.channel).sort()).toEqual(['in_app', 'push'])

    as(fran.id)
    const pending = (await (await listOrgs(req('GET'))).json()).organizations
    expect(pending).toEqual([expect.objectContaining({ id, pending: true })])
    expect((await accept(req('POST'), p({ id }))).status).toBe(200)
    const detail = await (await getOrg(req('GET'), p({ id }))).json()
    expect(detail.members.map((m: { user_id: string; pending: boolean }) => [m.user_id, m.pending])).toEqual([
      [ethan.id, false], [fran.id, false],
    ])
  })

  it('TC-ORG-002-R04: invite errors: new account 201, bad body 400, member 403, already member 409', async () => {
    const id = await createAs(ethan.id)
    as(ethan.id)
    const missing = await invite(req('POST', { email: 'ghost@example.com' }), p({ id }))
    expect(missing.status).toBe(201)
    expect((await missing.json()).email_sent).toBe(true)
    expect((await invite(req('POST', { email: fran.email, contact: 'Fran' }), p({ id }))).status).toBe(400)
    await invite(req('POST', { email: fran.email }), p({ id }))
    as(fran.id)
    await accept(req('POST'), p({ id }))
    expect((await invite(req('POST', { email: sam.email }), p({ id }))).status).toBe(403)
    as(ethan.id)
    expect((await invite(req('POST', { email: fran.email }), p({ id }))).status).toBe(409)
  })

  it('TC-ORG-002-R05: decline removes only my pending invitation', async () => {
    const id = await createAs(ethan.id)
    as(ethan.id)
    await invite(req('POST', { email: fran.email }), p({ id }))
    as(mallory.id)
    expect((await decline(req('POST'), p({ id }))).status).toBe(404)
    as(fran.id)
    expect((await decline(req('POST'), p({ id }))).status).toBe(200)
    expect(db.rows('organization_members').map(r => r.user_id)).toEqual([ethan.id])
  })

  it('TC-ORG-002-R06: role change and removal rules, last owner cannot leave', async () => {
    const id = await createAs(ethan.id)
    as(ethan.id)
    await invite(req('POST', { email: fran.email }), p({ id }))
    as(fran.id)
    await accept(req('POST'), p({ id }))
    expect((await changeRole(req('PATCH', { role: 'admin' }), p({ id, userId: fran.id }))).status).toBe(403)
    as(ethan.id)
    const lastOwner = await removeMember(req('DELETE'), p({ id, userId: ethan.id }))
    expect(lastOwner.status).toBe(409)
    expect((await lastOwner.json()).code).toBe('LAST_OWNER')
    expect((await changeRole(req('PATCH', { role: 'member' }), p({ id, userId: ethan.id }))).status).toBe(409)
    expect((await changeRole(req('PATCH', { role: 'admin' }), p({ id, userId: fran.id }))).status).toBe(200)
    as(fran.id)
    expect((await removeMember(req('DELETE'), p({ id, userId: fran.id }))).status).toBe(200)
    expect(db.rows('organization_members').map(r => r.user_id)).toEqual([ethan.id])
  })

  it('TC-ORG-002-R07: rename by owner, delete by owner only', async () => {
    const id = await createAs(ethan.id)
    as(ethan.id)
    const renamed = await patchOrg(req('PATCH', { description: 'Studio' }), p({ id }))
    expect((await renamed.json()).organization.description).toBe('Studio')
    expect((await deleteOrg(req('DELETE'), p({ id }))).status).toBe(200)
    expect(db.rows('organizations')).toEqual([])
  })

  it('TC-ORG-003-R01: attach a calendar; members list it; pending and outsiders cannot', async () => {
    const id = await createAs(ethan.id)
    db.rows('shared_calendars').push({ id: CAL, name: 'Team', owner_id: ethan.id, color: '#000', description: null, organization_id: null })
    as(ethan.id)
    await invite(req('POST', { email: fran.email }), p({ id }))
    await invite(req('POST', { email: sam.email }), p({ id }))
    as(fran.id)
    await accept(req('POST'), p({ id }))
    expect((await attachCalendar(req('POST', { calendar_id: CAL }), p({ id }))).status).toBe(403)
    as(ethan.id)
    expect((await attachCalendar(req('POST', { calendar_id: CAL }), p({ id }))).status).toBe(200)
    expect(db.rows('shared_calendar_members')).toEqual([
      expect.objectContaining({ calendar_id: CAL, user_id: fran.id, role: 'editor' }),
    ])
    as(fran.id)
    expect((await (await listCalendars(req('GET'), p({ id }))).json()).calendars.map((c: { id: string }) => c.id)).toEqual([CAL])
    as(sam.id)
    expect((await listCalendars(req('GET'), p({ id }))).status).toBe(404)
    as(mallory.id)
    expect((await listCalendars(req('GET'), p({ id }))).status).toBe(404)
  })

  it('ORG-015: session preview, management and acceptance share a single token lifecycle', async () => {
    const id = await createAs(ethan.id)
    const created = await invite(req('POST', { user_id: fran.id, role: 'viewer' }), p({ id }))
    const { invitation_id } = await created.json()
    const latest = () => vi.mocked(sendInvitationEmail).mock.calls.at(-1)![0].token
    const old = latest()
    const body = { invitation_id, action: 'resend' }
    expect((await manage(req('POST', body), p({ id }))).status).toBe(200)
    as(sam.id)
    expect((await manage(req('POST', body), p({ id }))).status).toBe(404)
    const preview = await respond(req('POST', { action: 'preview', token: latest() }))
    expect(await preview.json()).toMatchObject({ matches: false, email: fran.email })
    as(fran.id)
    expect((await respond(req('POST', { action: 'accept', token: old }))).status).toBe(404)
    expect((await respond(req('POST', { action: 'accept', token: latest() }))).status).toBe(200)
    expect((await (await getOrg(req('GET'), p({ id }))).json()).my_role).toBe('viewer')
  })

  it('TC-ORG-002-R08: malformed ids are 404, not a database error', async () => {
    as(ethan.id)
    expect((await getOrg(req('GET'), p({ id: 'not-a-uuid' }))).status).toBe(404)
  })
})

vi.mock('@/lib/organizations/invitationEmail', () => ({ sendInvitationEmail: vi.fn(async () => undefined) }))
