import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeDb, USERS, allUsers } from '@/lib/organizations/coreFakeDb.testutil'
import { OrganizationMembers } from '@/lib/organizations/members'
import { OrganizationService } from '@/lib/organizations/core'

/**
 * ORG-003: POST /api/calendars with organization_id, POST
 * /api/public/v1/calendars with organization_id, and organization names on
 * GET /api/calendars.
 */

const state = vi.hoisted(() => ({
  db: null as unknown,
  userId: null as string | null,
  key: null as null | { userId: string; scopes: string[] },
}))

/** The session client: the create RPC writes as the signed-in user. */
class SessionDb extends FakeDb {
  async rpc(name: string, args: Record<string, any>): Promise<{ data: any; error: any }> {
    if (name !== 'create_shared_calendar') return super.rpc(name, args)
    const calendar = { id: `cal-${this.rows('shared_calendars').length + 1}`, name: args.p_name, owner_id: state.userId, color: args.p_color, description: args.p_description, organization_id: null }
    this.rows('shared_calendars').push(calendar)
    this.rows('shared_calendar_members').push({ calendar_id: calendar.id, user_id: state.userId, role: 'owner', accepted_at: 'now' })
    return { data: calendar, error: null }
  }
}

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => state.db }))
vi.mock('@/lib/auth/requestAuth', () => ({
  authenticateRequest: vi.fn(async () => (state.userId ? { user: { id: state.userId }, supabase: state.db, authMode: 'cookie', scopes: [] } : null)),
}))
vi.mock('@/lib/auth/apiKey', () => ({
  validateApiKeyFromHeader: vi.fn(async () => state.key),
  requireScope: (scopes: string[], scope: string) => scopes.includes(scope),
}))

import { GET as sessionList, POST as sessionCreate } from './route'
import { POST as publicCreate } from '../public/v1/calendars/route'

const { ethan, fran, sam, mallory } = USERS
let db: SessionDb
let orgId: string

const post = (url: string, body: unknown) => new Request(url, {
  method: 'POST', headers: { Authorization: 'Bearer sc-test', 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const sessionPost = (body: unknown) => new Request('https://scholarcal.com/api/calendars', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
const rolesOn = (calendarId: string) => Object.fromEntries(
  db.rows('shared_calendar_members').filter(r => r.calendar_id === calendarId).map(r => [r.user_id, r.role]),
)

beforeEach(async () => {
  db = new SessionDb({}, allUsers())
  state.db = db
  state.userId = null
  state.key = null
  orgId = (await new OrganizationService(db).create(ethan.id, { name: 'Xynprize' })).id
  const members = new OrganizationMembers(db)
  await members.invite(ethan.id, orgId, { email: fran.email })
  await members.accept(fran.id, orgId)
  await members.invite(ethan.id, orgId, { email: sam.email }) // stays pending
})

describe('ORG-003 creating organization calendars', () => {
  it('TC-ORG-003-R02: session create with organization_id tags it and adds accepted members as editors', async () => {
    state.userId = ethan.id
    const res = await sessionCreate(sessionPost({ name: 'Team', organization_id: orgId }))
    expect(res.status).toBe(201)
    const { calendar } = await res.json()
    expect(calendar.organization_id).toBe(orgId)
    expect(rolesOn(calendar.id)).toEqual({ [ethan.id]: 'owner', [fran.id]: 'editor' })
  })

  it('TC-ORG-003-R03: plain members and outsiders are refused before anything is created', async () => {
    state.userId = fran.id
    expect((await sessionCreate(sessionPost({ name: 'Team', organization_id: orgId }))).status).toBe(403)
    state.userId = mallory.id
    expect((await sessionCreate(sessionPost({ name: 'Team', organization_id: orgId }))).status).toBe(404)
    state.userId = sam.id
    expect((await sessionCreate(sessionPost({ name: 'Team', organization_id: orgId }))).status).toBe(404)
    expect(db.rows('shared_calendars')).toEqual([])
  })

  it('TC-ORG-003-R04: a create without organization_id is unchanged', async () => {
    state.userId = ethan.id
    const { calendar } = await (await sessionCreate(sessionPost({ name: 'Solo' }))).json()
    expect(calendar.organization_id).toBeNull()
    expect(rolesOn(calendar.id)).toEqual({ [ethan.id]: 'owner' })
  })

  it('TC-ORG-003-R05: GET /api/calendars labels organization calendars with the organization name', async () => {
    state.userId = ethan.id
    await sessionCreate(sessionPost({ name: 'Team', organization_id: orgId }))
    await sessionCreate(sessionPost({ name: 'Solo' }))
    // The owned query embeds members; the fake ignores the embed, which is fine here.
    const { calendars } = await (await sessionList(new Request('https://scholarcal.com/api/calendars'))).json()
    const byName = Object.fromEntries(calendars.map((c: { name: string; organization_name?: string | null }) => [c.name, c.organization_name ?? null]))
    expect(byName).toEqual({ Team: 'Xynprize', Solo: null })
  })

  it('TC-ORG-003-R06: public create with organization_id (agent:write) attaches; other keys are refused', async () => {
    state.key = { userId: ethan.id, scopes: ['agent:read', 'agent:write'] }
    const res = await publicCreate(post('https://scholarcal.com/api/public/v1/calendars', { name: 'Agent jobs', organization_id: orgId }))
    expect(res.status).toBe(201)
    const { data } = await res.json()
    expect(data.organization_id).toBe(orgId)
    expect(rolesOn(data.id)).toEqual({ [ethan.id]: 'owner', [fran.id]: 'editor' })

    state.key = { userId: mallory.id, scopes: ['agent:read', 'agent:write'] }
    const denied = await publicCreate(post('https://scholarcal.com/api/public/v1/calendars', { name: 'Sneaky', organization_id: orgId }))
    expect(denied.status).toBe(404)
    expect(db.rows('shared_calendars').map(c => c.name)).toEqual(['Agent jobs'])
  })
})

vi.mock('@/lib/organizations/invitationEmail', () => ({ sendInvitationEmail: vi.fn(async () => undefined) }))
