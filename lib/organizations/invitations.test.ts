import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganizationService } from './core'
import { OrganizationMembers } from './members'
import { Invitations } from './invitations'
import { FakeDb, USERS, allUsers } from './coreFakeDb.testutil'
import { canWriteToSharedCalendar, getAccessibleEventForUser } from '@/lib/sharedCalendars/access'
import { ids, seedOrgDb } from './assignmentsTestSeed'
import { EventAssignmentService } from './assignments'
import { EventWorkService } from './work'

const { ethan, fran, sam } = USERS
const sent: Array<{ text: string; html: string; subject: string }> = []
const token = (index = 0) => sent[index].text.match(/join\/org\?token=([a-f0-9]{64})/)![1]
let db: FakeDb
let org: string
let members: OrganizationMembers
let links: Invitations

beforeEach(async () => {
  sent.length = 0
  vi.stubEnv('RESEND_API_KEY', 'stub')
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('https://api.resend.com/emails')
    sent.push(JSON.parse(String(init.body)))
    return new Response('{}')
  }))
  db = new FakeDb({ user_settings: [{ user_id: fran.id, notify_email: false }] }, allUsers())
  org = (await new OrganizationService(db).create(ethan.id, { name: 'Team <Fun>' })).id
  members = new OrganizationMembers(db)
  links = new Invitations(db)
})
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('Organization invitation lifecycle', () => {
  it('ORG-013 sends one required email despite preferences, plus both notices, and refreshes role only', async () => {
    await members.invite(ethan.id, org, { user_id: fran.id })
    await members.invite(ethan.id, org, { email: fran.email, role: 'admin' })
    expect(sent).toHaveLength(1)
    expect(sent[0].subject).toBe('Ethan invited you to Team <Fun> on ScholarCal')
    expect(sent[0].html).toContain('Team &lt;Fun&gt;')
    expect(sent[0].text).toContain('Cool regards,\nThe ScholarCal Team')
    expect(db.rows('notification_queue').map(r => r.channel)).toEqual(['in_app', 'push'])
    expect(db.rows('organization_invitations')[0]).toMatchObject({ role: 'admin', send_count: 1 })
    expect(JSON.stringify(db.tables)).not.toContain(token())
    expect((await members.accept(fran.id, org)).role).toBe('admin')
    await expect(links.respond(fran.id, 'accept', { token: token() })).rejects.toMatchObject({ status: 404 })
  })

  it('ORG-012 binds signup to the invited address and ORG-014 synchronizes calendar access', async () => {
    const email = 'new@example.com'
    await members.invite(ethan.id, org, { email, role: 'viewer' })
    expect(sent[0].text).toContain('Sign up and accept')
    const target = { token: token() }
    await expect(links.respond(sam.id, 'accept', target)).rejects.toMatchObject({ status: 403 })
    db.users.push({ email, id: 'new' })
    const calendar = { id: 'cal', owner_id: ethan.id, organization_id: org }
    db.rows('shared_calendars').push(calendar)
    await links.respond('new', 'accept', target)
    const grant = db.rows('shared_calendar_members')[0]
    expect(grant).toMatchObject({ role: 'viewer', user_id: 'new' })
    grant.shared_calendars = calendar
    db.rows('user_events').push({ id: 'event', user_id: 'new', shared_calendar_id: 'cal' })
    expect((await canWriteToSharedCalendar(db, 'new', 'cal')).allowed).toBe(false)
    expect(await getAccessibleEventForUser(db, 'new', 'event')).toMatchObject({ canRead: true, canWrite: false })
    await members.changeRole(ethan.id, org, 'new', 'member')
    expect(grant.role).toBe('editor')
    await members.changeRole(ethan.id, org, 'new', 'viewer')
    expect(grant.role).toBe('viewer')
  })

  it('ORG-014 lets viewers receive and update assignments but denies assignment and work edits', async () => {
    const seed = seedOrgDb()
    seed.rows('organization_members').push({ organization_id: ids.orgA, user_id: ids.vic, role: 'viewer', accepted_at: 'now' })
    const service = new EventAssignmentService(seed)
    const { assignment } = await service.assign(ids.ethan, ids.review, { assignee: ids.vic })
    expect((await service.setMyStatus(ids.vic, assignment.id, 'done')).status).toBe('done')
    await expect(service.assign(ids.vic, ids.review, { assignee: ids.fran })).rejects.toMatchObject({ status: 403 })
    await expect(new EventWorkService(seed).set(ids.vic, ids.review, { status: 'done' })).rejects.toMatchObject({ status: 403 })
  })

  it('ORG-015/016 enforces expiry, manager permissions, rotation and revocation on both paths', async () => {
    const { invitation_id: id } = await members.invite(ethan.id, org, { email: fran.email })
    const row = db.rows('organization_invitations')[0]
    row.expires_at = new Date(0).toISOString()
    await expect(members.accept(fran.id, org)).rejects.toMatchObject({ status: 410 })
    await expect(links.respond(fran.id, 'accept', { token: token() })).rejects.toMatchObject({ status: 410 })
    await expect(links.manage(sam.id, org, id, 'resend')).rejects.toMatchObject({ status: 404 })
    await links.manage(ethan.id, org, id, 'resend')
    expect(token(1)).not.toBe(token())
    expect(row.send_count).toBe(2)
    expect(Date.parse(row.expires_at)).toBeGreaterThan(Date.now() + 6 * 86400000)
    await expect(links.respond(fran.id, 'accept', { token: token() })).rejects.toMatchObject({ status: 404 })
    await links.manage(ethan.id, org, id, 'revoke')
    await expect(links.respond(fran.id, 'accept', { token: token(1) })).rejects.toMatchObject({ status: 404 })
    await expect(members.accept(fran.id, org)).rejects.toMatchObject({ status: 404 })
  })
})
