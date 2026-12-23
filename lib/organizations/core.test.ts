import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganizationError, OrganizationService } from './core'
import { OrganizationMembers } from './members'
import { OrganizationCalendars } from './calendars'
import { ORGANIZATION_INVITE_CHANNELS, buildOrganizationInviteRows } from './invites'
import { FakeDb, USERS, allUsers } from './coreFakeDb.testutil'
import { inAppNotificationHref } from '@/lib/notifications/inApp'

const { ethan, fran, sam, mallory } = USERS

let db: FakeDb
let orgs: OrganizationService
let members: OrganizationMembers
let calendars: OrganizationCalendars

beforeEach(() => {
  db = new FakeDb({}, allUsers())
  orgs = new OrganizationService(db)
  members = new OrganizationMembers(db)
  calendars = new OrganizationCalendars(db)
})

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(OrganizationError)
  await promise.catch((error: OrganizationError) => expect(error.code).toBe(code))
}

async function orgWithFran() {
  const org = await orgs.create(ethan.id, { name: 'Xynprize' })
  await members.invite(ethan.id, org.id, { email: fran.email })
  await members.accept(fran.id, org.id)
  return org
}

describe('ORG-002 organizations core', () => {
  it('TC-ORG-002-01: create makes the creator an accepted owner', async () => {
    const org = await orgs.create(ethan.id, { name: '  Xynprize  ', description: 'Agency' })
    expect(org).toMatchObject({ name: 'Xynprize', role: 'owner', pending: false, member_count: 1 })
    expect(db.rows('organization_members')).toEqual([
      expect.objectContaining({ organization_id: org.id, user_id: ethan.id, role: 'owner', accepted_at: expect.any(String) }),
    ])
  })

  it('TC-ORG-002-02: rejects empty and over-long names', async () => {
    await expectCode(orgs.create(ethan.id, { name: '   ' }), 'VALIDATION_FAILED')
    await expectCode(orgs.create(ethan.id, { name: 'x'.repeat(81) }), 'VALIDATION_FAILED')
  })

  it('TC-ORG-002-03: list shows only my organizations, pending invites flagged', async () => {
    const mine = await orgs.create(ethan.id, { name: 'Xynprize' })
    await orgs.create(mallory.id, { name: 'Mallory Co' })
    await members.invite(ethan.id, mine.id, { email: fran.email })

    expect((await orgs.list(ethan.id)).map(o => o.name)).toEqual(['Xynprize'])
    expect(await orgs.list(fran.id)).toEqual([expect.objectContaining({ id: mine.id, pending: true, role: 'member', member_count: 1 })])
    expect(await orgs.list(sam.id)).toEqual([])
  })

  it('TC-ORG-002-04: get returns members with name, email, role and pending; non-members get 404', async () => {
    const org = await orgs.create(ethan.id, { name: 'Xynprize' })
    await members.invite(ethan.id, org.id, { email: fran.email })
    const detail = await orgs.get(ethan.id, org.id)
    expect(detail.my_user_id).toBe(ethan.id)
    expect(detail.members).toEqual([
      expect.objectContaining({ user_id: ethan.id, name: 'Ethan', email: ethan.email, role: 'owner', pending: false }),
      expect.objectContaining({ user_id: fran.id, name: 'Fran', email: fran.email, role: 'member', pending: true }),
    ])
    await expectCode(orgs.get(mallory.id, org.id), 'ORGANIZATION_NOT_FOUND')
  })

  it('TC-ORG-002-05: a pending invitee sees the organization but not the member list', async () => {
    const org = await orgs.create(ethan.id, { name: 'Xynprize' })
    await members.invite(ethan.id, org.id, { email: fran.email })
    const detail = await orgs.get(fran.id, org.id)
    expect(detail.my_pending).toBe(true)
    expect(detail.members.map(m => m.user_id)).toEqual([fran.id])
    expect(detail.calendars).toEqual([])
  })

  it('TC-ORG-002-06: invite by email queues in-app + push, idempotently', async () => {
    const org = await orgs.create(ethan.id, { name: 'Xynprize' })
    const first = await members.invite(ethan.id, org.id, { email: 'FRAN@example.com' })
    expect(first).toMatchObject({ created: true, notified: true, member: { user_id: fran.id, pending: true, role: 'member' } })
    const again = await members.invite(ethan.id, org.id, { email: fran.email })
    expect(again.created).toBe(false)

    const queue = db.rows('notification_queue')
    expect(queue.map(row => row.channel).sort()).toEqual(['in_app', 'push'])
    expect(queue.every(row => row.user_id === fran.id && row.entity_type === 'organization' && row.entity_id === org.id)).toBe(true)
    expect(queue.map(row => row.idempotency_key).sort()).toEqual([
      `org-invite:${first.invitation_id}:${fran.id}:in_app`,
      `org-invite:${first.invitation_id}:${fran.id}:push`,
    ])
    expect(queue[0].payload).toMatchObject({ url: '/settings?tab=organizations', deep_link: 'scholarcal://settings/organizations' })
    expect(queue[0].body).toContain('Ethan invited you to join Xynprize')
  })

  it('TC-ORG-002-07: never queues email or sms', () => {
    expect([...ORGANIZATION_INVITE_CHANNELS]).toEqual(['in_app', 'push'])
    const rows = buildOrganizationInviteRows({ organizationId: 'o', organizationName: 'X', inviteeUserId: 'u', inviterName: 'E', role: 'member' })
    expect(rows.map(r => r.channel)).not.toContain('email')
    expect(rows.map(r => r.channel)).not.toContain('sms')
    // Tapping the bell item or the web push opens Settings > Organizations.
    expect(inAppNotificationHref(rows[0].payload)).toBe('/settings?tab=organizations')
  })

  it('TC-ORG-002-08: invite by saved contact name uses only the caller\'s contacts', async () => {
    db.rows('contacts').push(
      { id: 'c1', user_id: ethan.id, name: 'Fran', email: fran.email },
      { id: 'c2', user_id: mallory.id, name: 'Sam', email: sam.email },
    )
    const org = await orgs.create(ethan.id, { name: 'Xynprize' })
    const result = await members.invite(ethan.id, org.id, { contact: 'fran' })
    expect(result.member.user_id).toBe(fran.id)
    // Mallory's contact "Sam" is not Ethan's contact.
    await expectCode(members.invite(ethan.id, org.id, { contact: 'Sam' }), 'CONTACT_NOT_FOUND')
  })

  it('TC-ORG-002-09: unknown accounts get an email without a pending membership', async () => {
    const org = await orgs.create(ethan.id, { name: 'Xynprize' })
    expect((await members.invite(ethan.id, org.id, { email: 'nobody@example.com' })).email_sent).toBe(true)
    expect(db.rows('organization_members')).toHaveLength(1)
    expect(db.rows('notification_queue')).toHaveLength(0)
  })

  it('TC-ORG-002-10: plain members, pending invitees and outsiders cannot invite', async () => {
    const org = await orgWithFran()
    await members.invite(ethan.id, org.id, { email: sam.email })
    await expectCode(members.invite(fran.id, org.id, { email: mallory.email }), 'ORGANIZATION_FORBIDDEN')
    await expectCode(members.invite(sam.id, org.id, { email: mallory.email }), 'ORGANIZATION_NOT_FOUND')
    await expectCode(members.invite(mallory.id, org.id, { email: sam.email }), 'ORGANIZATION_NOT_FOUND')
  })

  it('TC-ORG-002-11: accept and decline only touch the caller\'s own invitation', async () => {
    const org = await orgs.create(ethan.id, { name: 'Xynprize' })
    await members.invite(ethan.id, org.id, { email: fran.email })
    await expectCode(members.accept(mallory.id, org.id), 'INVITATION_NOT_FOUND')
    await members.accept(fran.id, org.id)
    await expectCode(members.decline(fran.id, org.id), 'USE_LEAVE')

    await members.invite(ethan.id, org.id, { email: sam.email })
    await members.decline(sam.id, org.id)
    expect(db.rows('organization_members').map(r => r.user_id).sort()).toEqual([ethan.id, fran.id].sort())
  })

  it('TC-ORG-002-12: role changes need owner/admin, and the last owner cannot be demoted', async () => {
    const org = await orgWithFran()
    await expectCode(members.changeRole(fran.id, org.id, fran.id, 'admin'), 'ORGANIZATION_FORBIDDEN')
    await expectCode(members.changeRole(ethan.id, org.id, ethan.id, 'member'), 'LAST_OWNER')
    await members.changeRole(ethan.id, org.id, fran.id, 'admin')
    // An admin cannot touch owners or mint owners.
    await expectCode(members.changeRole(fran.id, org.id, ethan.id, 'member'), 'ORGANIZATION_FORBIDDEN')
    await expectCode(members.changeRole(fran.id, org.id, fran.id, 'owner'), 'ORGANIZATION_FORBIDDEN')
    await members.changeRole(ethan.id, org.id, fran.id, 'owner')
    await members.changeRole(fran.id, org.id, ethan.id, 'member')
    expect(db.rows('organizations')[0].owner_id).toBe(fran.id)
  })

  it('TC-ORG-002-13: the last owner cannot leave; members can; admins remove members', async () => {
    const org = await orgWithFran()
    await expectCode(members.remove(ethan.id, org.id, ethan.id), 'LAST_OWNER')
    await members.invite(ethan.id, org.id, { email: sam.email })
    await members.accept(sam.id, org.id)
    await expectCode(members.remove(fran.id, org.id, sam.id), 'ORGANIZATION_FORBIDDEN')
    await members.changeRole(ethan.id, org.id, fran.id, 'admin')
    await expectCode(members.remove(fran.id, org.id, ethan.id), 'ORGANIZATION_FORBIDDEN')
    await members.remove(fran.id, org.id, sam.id)
    await members.remove(fran.id, org.id, fran.id)
    expect(db.rows('organization_members').map(r => r.user_id)).toEqual([ethan.id])
    await expectCode(members.remove(mallory.id, org.id, ethan.id), 'ORGANIZATION_NOT_FOUND')
  })

  it('TC-ORG-002-14: rename needs owner/admin; delete needs owner', async () => {
    const org = await orgWithFran()
    await expectCode(orgs.update(fran.id, org.id, { name: 'Taken over' }), 'ORGANIZATION_FORBIDDEN')
    await expectCode(orgs.update(mallory.id, org.id, { name: 'Taken over' }), 'ORGANIZATION_NOT_FOUND')
    expect((await orgs.update(ethan.id, org.id, { name: 'Xyn', description: 'Studio' })).name).toBe('Xyn')
    await members.changeRole(ethan.id, org.id, fran.id, 'admin')
    await expectCode(orgs.delete(fran.id, org.id), 'ORGANIZATION_FORBIDDEN')
    await orgs.delete(ethan.id, org.id)
    expect(db.rows('organizations')).toEqual([])
  })

  it('TC-ORG-002-15: createOrReuse is idempotent by owned name', async () => {
    const first = await orgs.createOrReuse(ethan.id, { name: 'Xynprize' })
    const second = await orgs.createOrReuse(ethan.id, { name: ' xynprize ' })
    expect(first.created).toBe(true)
    expect(second).toMatchObject({ created: false, organization: { id: first.organization.id } })
    expect((await orgs.createOrReuse(fran.id, { name: 'Xynprize' })).created).toBe(true)
  })
})

describe('ORG-003 organization calendars', () => {
  function seedCalendar(id: string, ownerId: string, organizationId: string | null = null) {
    db.rows('shared_calendars').push({ id, name: `Cal ${id}`, owner_id: ownerId, color: '#000', description: null, organization_id: organizationId })
    db.rows('shared_calendar_members').push({ calendar_id: id, user_id: ownerId, role: 'owner', accepted_at: 'now' })
  }
  const calendarRoles = (calendarId: string) => Object.fromEntries(
    db.rows('shared_calendar_members').filter(r => r.calendar_id === calendarId).map(r => [r.user_id, r.role]),
  )

  it('TC-ORG-003-01: attach makes every accepted member an editor; owner keeps owner; pending gets nothing', async () => {
    const org = await orgWithFran()
    await members.invite(ethan.id, org.id, { email: sam.email })
    seedCalendar('cal-1', ethan.id)
    await calendars.attach(ethan.id, org.id, 'cal-1')
    expect(db.rows('shared_calendars')[0].organization_id).toBe(org.id)
    expect(calendarRoles('cal-1')).toEqual({ [ethan.id]: 'owner', [fran.id]: 'editor' })
  })

  it('TC-ORG-003-02: accepting syncs the new member onto existing org calendars (viewer upgraded)', async () => {
    const org = await orgs.create(ethan.id, { name: 'Xynprize' })
    seedCalendar('cal-1', ethan.id)
    db.rows('shared_calendar_members').push({ calendar_id: 'cal-1', user_id: fran.id, role: 'viewer', accepted_at: 'then' })
    await calendars.attach(ethan.id, org.id, 'cal-1')
    expect(calendarRoles('cal-1')[fran.id]).toBe('viewer')
    await members.invite(ethan.id, org.id, { email: fran.email })
    await members.accept(fran.id, org.id)
    expect(calendarRoles('cal-1')[fran.id]).toBe('editor')
  })

  it('TC-ORG-003-03: removal and leave drop calendar membership but never a calendar the member owns', async () => {
    const org = await orgWithFran()
    seedCalendar('cal-e', ethan.id)
    await calendars.attach(ethan.id, org.id, 'cal-e')
    await members.changeRole(ethan.id, org.id, fran.id, 'admin')
    seedCalendar('cal-f', fran.id)
    await calendars.attach(fran.id, org.id, 'cal-f')
    expect(calendarRoles('cal-f')).toEqual({ [fran.id]: 'owner', [ethan.id]: 'editor' })

    await members.remove(fran.id, org.id, fran.id)
    expect(calendarRoles('cal-e')).toEqual({ [ethan.id]: 'owner' })
    expect(calendarRoles('cal-f')).toEqual({ [fran.id]: 'owner', [ethan.id]: 'editor' })
  })

  it('TC-ORG-003-04: only managers attach, only calendars they own, never one in another org', async () => {
    const org = await orgWithFran()
    const other = await orgs.create(mallory.id, { name: 'Other' })
    seedCalendar('cal-e', ethan.id)
    seedCalendar('cal-f', fran.id)
    seedCalendar('cal-m', mallory.id, other.id)
    await expectCode(calendars.attach(fran.id, org.id, 'cal-f'), 'ORGANIZATION_FORBIDDEN')
    await expectCode(calendars.attach(mallory.id, org.id, 'cal-m'), 'ORGANIZATION_NOT_FOUND')
    await expectCode(calendars.attach(ethan.id, org.id, 'cal-f'), 'CALENDAR_NOT_OWNED')
    await expectCode(calendars.attach(ethan.id, org.id, 'missing'), 'CALENDAR_NOT_FOUND')
    db.rows('shared_calendars').find(c => c.id === 'cal-e')!.organization_id = other.id
    await expectCode(calendars.attach(ethan.id, org.id, 'cal-e'), 'CALENDAR_IN_OTHER_ORGANIZATION')
  })

  it('TC-ORG-003-05: org calendar list is for accepted members only', async () => {
    const org = await orgWithFran()
    seedCalendar('cal-e', ethan.id)
    await calendars.attach(ethan.id, org.id, 'cal-e')
    expect((await calendars.listForMember(fran.id, org.id)).map(c => c.id)).toEqual(['cal-e'])
    await members.invite(ethan.id, org.id, { email: sam.email })
    await expectCode(calendars.listForMember(sam.id, org.id), 'ORGANIZATION_NOT_FOUND')
    await expectCode(calendars.listForMember(mallory.id, org.id), 'ORGANIZATION_NOT_FOUND')
    expect((await orgs.get(fran.id, org.id)).calendars.map(c => c.id)).toEqual(['cal-e'])
  })
})

vi.mock('@/lib/organizations/invitationEmail', () => ({ sendInvitationEmail: vi.fn(async () => undefined) }))
