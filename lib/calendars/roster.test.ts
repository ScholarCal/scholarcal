import { describe, expect, it } from 'vitest'
import { toCalendarRoster } from './roster'

const OWNER = '11111111-1111-4111-8111-111111111111'
const MEMBER = '22222222-2222-4222-8222-222222222222'

/** Exactly the shape get_shared_calendar_members returns for this calendar. */
const OWNER_VIEW = [
  { member_kind: 'member', user_id: OWNER, email: 'owner@example.com', role: 'owner', is_owner: true, accepted_at: '2026-08-04T01:08:02Z' },
  { member_kind: 'member', user_id: MEMBER, email: 'member@example.com', role: 'editor', is_owner: false, accepted_at: '2026-08-04T19:20:00Z' },
  { member_kind: 'invitation', user_id: null, email: null, role: 'viewer', is_owner: false, expires_at: '2026-08-11T01:08:10Z' },
  { member_kind: 'invitation', user_id: null, email: 'someone@example.com', role: 'editor', is_owner: false, expires_at: '2026-08-11T01:09:22Z' },
]

const MEMBER_VIEW = OWNER_VIEW.filter((r) => r.member_kind === 'member')

describe('roster shaping', () => {
  it('TC-ROS-01: separates accepted members from pending invitations', () => {
    const r = toCalendarRoster(OWNER_VIEW, OWNER)
    expect(r.members.map((m) => m.email))
      .toEqual(['owner@example.com', 'member@example.com'])
    expect(r.invitations).toHaveLength(2)
  })

  it('TC-ROS-02: flags unbound invite links, which is how the wrong account got in', () => {
    // A null invited_email is redeemable by whoever opens it. Rendering that as
    // a blank row is what let a Hide My Email relay account take an editor seat.
    const r = toCalendarRoster(OWNER_VIEW, OWNER)
    expect(r.openLinkCount).toBe(1)
    expect(r.invitations.find((i) => i.isOpenLink)?.email).toBeNull()
    expect(r.invitations.find((i) => !i.isOpenLink)?.email).toBe('someone@example.com')
  })

  it('TC-ROS-03: marks which row is the viewer', () => {
    expect(toCalendarRoster(OWNER_VIEW, OWNER).members.find((m) => m.isSelf)?.email)
      .toBe('owner@example.com')
    expect(toCalendarRoster(MEMBER_VIEW, MEMBER).members.find((m) => m.isSelf)?.email)
      .toBe('member@example.com')
  })

  it('TC-ROS-04: identifies the owner independently of who is viewing', () => {
    for (const viewer of [OWNER, MEMBER]) {
      const r = toCalendarRoster(OWNER_VIEW, viewer)
      expect(r.members.find((m) => m.isOwner)?.email).toBe('owner@example.com')
    }
  })

  it('TC-ROS-05: a member view carries no invitations and no owner powers', () => {
    // The RPC withholds invitations from non-owners; the shaper must not invent
    // them or imply the viewer can manage them.
    const r = toCalendarRoster(MEMBER_VIEW, MEMBER)
    expect(r.invitations).toEqual([])
    expect(r.openLinkCount).toBe(0)
    expect(r.viewerIsOwner).toBe(false)
  })

  it('TC-ROS-06: the owner viewing their own calendar is recognised as owner', () => {
    expect(toCalendarRoster(OWNER_VIEW, OWNER).viewerIsOwner).toBe(true)
    // Still true with no outstanding invitations, via the member row.
    expect(toCalendarRoster(MEMBER_VIEW, OWNER).viewerIsOwner).toBe(true)
  })

  it('TC-ROS-07: unknown roles degrade to viewer rather than leaking through', () => {
    const r = toCalendarRoster(
      [{ member_kind: 'member', user_id: MEMBER, email: 'x@y.com', role: 'superadmin', is_owner: false }],
      MEMBER,
    )
    expect(r.members[0].role).toBe('viewer')
  })

  it('TC-ROS-08: tolerates an empty or missing payload', () => {
    for (const input of [[], null, undefined]) {
      const r = toCalendarRoster(input, OWNER)
      expect(r.members).toEqual([])
      expect(r.invitations).toEqual([])
      expect(r.openLinkCount).toBe(0)
    }
  })
})
