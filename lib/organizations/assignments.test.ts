import { describe, expect, it } from 'vitest'
import { EventAssignmentService } from './assignments'
import { AssignmentError, formatEventTime } from './assignmentsAccess'
import { allowedChannels } from './assignmentsNotify'
import { EventWorkService } from './work'
import { ids, seedOrgDb } from './assignmentsTestSeed'

const now = () => new Date('2026-12-22T12:00:00.000Z')

async function rejection(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return error as AssignmentError
  }
  throw new Error('expected a rejection')
}

describe('ORG-004 event assignments', () => {
  it('TC-ORG-004-01: an editor assigns an accepted member by user id; in-app + push only, with title, time in their zone, assigner and instructions', async () => {
    const db = seedOrgDb()
    const result = await new EventAssignmentService(db, now).assign(ids.ethan, ids.review, {
      assignee: ids.fran,
      instructions: 'Review the PRs and every PR comment.',
    })
    expect(result.created).toBe(true)
    expect(result.notified).toBe(true)
    expect(result.assignment).toMatchObject({
      event_id: ids.review, organization_id: ids.orgA, assignee_user_id: ids.fran,
      assigned_by: ids.ethan, role: 'reviewer', status: 'pending',
    })
    const rows = db.notifications(ids.fran)
    expect(rows.map((row) => row.channel).sort()).toEqual(['in_app', 'push'])
    for (const row of rows) {
      expect(row.entity_type).toBe('event_assignment')
      expect(row.payload.event_id).toBe(ids.review)
      expect(row.title).toContain('Review billing PRs')
      expect(row.body).toContain('Ethan assigned you to review')
      expect(row.body).toContain('Review the PRs and every PR comment.')
      // 20:00Z is 3:00 PM in New York.
      expect(row.body).toContain('3:00 PM')
      expect(row.body).toContain('EST')
    }
    expect(db.notifications().some((row) => row.channel === 'email' || row.channel === 'sms')).toBe(false)
  })

  it('TC-ORG-004-02: resolves the assignee by email and by saved contact name', async () => {
    const byEmail = seedOrgDb()
    const email = await new EventAssignmentService(byEmail, now).assign(ids.ethan, ids.review, { assignee: 'FRAN@example.com' })
    expect(email.assignment.assignee_user_id).toBe(ids.fran)

    const byContact = seedOrgDb()
    const contact = await new EventAssignmentService(byContact, now).assign(ids.ethan, ids.review, { assignee: 'fran', role: 'worker' })
    expect(contact.assignment.assignee_user_id).toBe(ids.fran)
    expect(contact.assignment.role).toBe('worker')
  })

  it('TC-ORG-004-03: falls back to UTC ISO when the assignee has no timezone', async () => {
    const db = seedOrgDb()
    db.tables.user_settings = []
    await new EventAssignmentService(db, now).assign(ids.ethan, ids.review, { assignee: ids.fran })
    expect(db.notifications(ids.fran)[0].body).toContain('2026-12-23T20:00:00.000Z')
    expect(formatEventTime('2026-12-23T20:00:00.000Z', null, null)).toBe('2026-12-23T20:00:00.000Z')
  })

  it('TC-ORG-004-04: denies a non-member assignee, a pending-invite assignee and a member of another organization', async () => {
    const service = new EventAssignmentService(seedOrgDb(), now)
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.vic }))).code).toBe('ASSIGNEE_NOT_MEMBER')
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.pat }))).code).toBe('ASSIGNEE_INVITE_PENDING')
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.olga }))).code).toBe('ASSIGNEE_NOT_MEMBER')
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: 'nobody@example.com' }))).status).toBe(404)
  })

  it('TC-ORG-004-05: denies a viewer caller, an outsider (404), a personal event and a non-organization shared calendar', async () => {
    const db = seedOrgDb()
    const service = new EventAssignmentService(db, now)
    const viewer = await rejection(service.assign(ids.vic, ids.review, { assignee: ids.fran }))
    expect([viewer.status, viewer.code]).toEqual([403, 'ASSIGN_FORBIDDEN'])
    const outsider = await rejection(service.assign(ids.olga, ids.review, { assignee: ids.fran }))
    expect([outsider.status, outsider.code]).toEqual([404, 'EVENT_NOT_FOUND'])
    const pendingEditor = await rejection(service.assign(ids.pat, ids.review, { assignee: ids.fran }))
    expect(pendingEditor.status).toBe(404)
    expect((await rejection(service.assign(ids.ethan, ids.personal, { assignee: ids.fran }))).code).toBe('EVENT_NOT_IN_ORGANIZATION')
    expect((await rejection(service.assign(ids.ethan, ids.plainEvent, { assignee: ids.fran }))).code).toBe('EVENT_NOT_IN_ORGANIZATION')
    expect(db.rows('event_assignments')).toHaveLength(0)
    expect(db.notifications()).toHaveLength(0)
  })

  it('TC-ORG-004-06: an organization editor (not the calendar owner) can assign', async () => {
    const db = seedOrgDb()
    const result = await new EventAssignmentService(db, now).assign(ids.fran, ids.review, { assignee: ids.ethan })
    expect(result.assignment.assigned_by).toBe(ids.fran)
    expect(db.notifications(ids.ethan)).toHaveLength(2)
  })

  it('TC-ORG-004-07: depends_on gives waiting, or ready when the work is already done; other-org and unknown dependencies are refused', async () => {
    const db = seedOrgDb()
    const service = new EventAssignmentService(db, now)
    const waiting = await service.assign(ids.ethan, ids.review, { assignee: ids.fran, depends_on_event_id: ids.job })
    expect(waiting.assignment.status).toBe('waiting')
    expect(waiting.assignment.ready_at).toBeNull()

    const done = seedOrgDb()
    await new EventWorkService(done, now).set(ids.ethan, ids.job, { status: 'done', links: ['https://github.com/o/r/pull/1'] })
    const ready = await new EventAssignmentService(done, now).assign(ids.ethan, ids.review, { assignee: ids.fran, depends_on_event_id: ids.job })
    expect(ready.assignment.status).toBe('ready')
    expect(ready.assignment.ready_at).toBe(now().toISOString())
    expect(done.notifications(ids.fran).find((row) => row.channel === 'in_app')?.body).toContain('https://github.com/o/r/pull/1')

    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.fran, depends_on_event_id: ids.otherOrgEvent, role: 'worker' }))).code).toBe('DEPENDS_ON_INVALID')
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.fran, depends_on_event_id: ids.personal, role: 'worker' }))).code).toBe('DEPENDS_ON_INVALID')
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.fran, depends_on_event_id: ids.review, role: 'worker' }))).code).toBe('DEPENDS_ON_INVALID')
  })

  it('TC-ORG-004-08: re-assigning is idempotent and re-notifies only when the instructions change', async () => {
    const db = seedOrgDb()
    const service = new EventAssignmentService(db, now)
    const first = await service.assign(ids.ethan, ids.review, { assignee: ids.fran, instructions: 'Check tests' })
    const repeat = await service.assign(ids.ethan, ids.review, { assignee: 'fran@example.com', instructions: 'Check tests' })
    expect(repeat.created).toBe(false)
    expect(repeat.notified).toBe(false)
    expect(repeat.assignment.id).toBe(first.assignment.id)
    expect(db.rows('event_assignments')).toHaveLength(1)
    expect(db.notifications(ids.fran)).toHaveLength(2)

    const changed = await service.assign(ids.ethan, ids.review, { assignee: ids.fran, instructions: 'Check tests and docs' })
    expect(changed.notified).toBe(true)
    expect(db.rows('event_assignments')[0].instructions).toBe('Check tests and docs')
    expect(db.notifications(ids.fran)).toHaveLength(4)
    expect(db.notifications(ids.fran).filter((row) => row.channel === 'in_app').at(-1)?.title).toMatch(/^Updated assignment/)
  })

  it('TC-ORG-004-09: rejects instructions over 4000 characters and unknown roles', async () => {
    const service = new EventAssignmentService(seedOrgDb(), now)
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.fran, instructions: 'x'.repeat(4001) }))).code).toBe('INSTRUCTIONS_TOO_LONG')
    expect((await rejection(service.assign(ids.ethan, ids.review, { assignee: ids.fran, role: 'boss' as never }))).code).toBe('INVALID_ROLE')
  })

  it('TC-ORG-004-10: the assignee sets their own status; nobody else can', async () => {
    const db = seedOrgDb()
    const service = new EventAssignmentService(db, now)
    const { assignment } = await service.assign(ids.ethan, ids.review, { assignee: ids.fran })
    expect((await rejection(service.setMyStatus(ids.ethan, assignment.id, 'done'))).status).toBe(404)
    const progress = await service.setMyStatus(ids.fran, assignment.id, 'in_progress')
    expect(progress.status).toBe('in_progress')
    const done = await service.setMyStatus(ids.fran, assignment.id, 'done')
    expect(done.completed_at).toBe(now().toISOString())
    expect((await rejection(service.setMyStatus(ids.fran, assignment.id, 'ready' as never))).code).toBe('INVALID_STATUS')
  })

  it('TC-ORG-004-11: "assigned to me" lists only the caller\'s, open and upcoming first, and drops orgs they left', async () => {
    const db = seedOrgDb()
    const service = new EventAssignmentService(db, now)
    await service.assign(ids.ethan, ids.review, { assignee: ids.fran })
    const job = await service.assign(ids.ethan, ids.job, { assignee: ids.fran, role: 'worker' })
    await service.assign(ids.fran, ids.job, { assignee: ids.ethan })
    await service.setMyStatus(ids.fran, job.assignment.id, 'done')

    const open = await service.listMine(ids.fran)
    expect(open.map((item) => item.event_id)).toEqual([ids.review])
    const all = await service.listMine(ids.fran, { includeDone: true })
    expect(all.map((item) => [item.event_id, item.status])).toEqual([[ids.review, 'pending'], [ids.job, 'done']])
    expect(all.every((item) => item.assignee_user_id === ids.fran)).toBe(true)
    expect(all[0].event.title).toBe('Review billing PRs')

    db.rows('organization_members').find((row) => row.user_id === ids.fran)!.accepted_at = null
    expect(await service.listMine(ids.fran, { includeDone: true })).toEqual([])
  })

  it('TC-ORG-004-12: event assignments are visible to org members and calendar members, with the work item; outsiders get 404', async () => {
    const db = seedOrgDb()
    const service = new EventAssignmentService(db, now)
    await service.assign(ids.ethan, ids.review, { assignee: ids.fran, depends_on_event_id: ids.job })
    await new EventWorkService(db, now).set(ids.ethan, ids.job, { status: 'in_progress', links: ['https://github.com/o/r/pull/9'] })

    const forFran = await service.listForEvent(ids.fran, ids.review)
    expect(forFran.organization_id).toBe(ids.orgA)
    expect(forFran.can_assign).toBe(true)
    expect(forFran.assignments).toHaveLength(1)
    expect(forFran.assignments[0]).toMatchObject({ assignee_name: 'Fran Dumary', assigned_by_name: 'Ethan' })
    expect(forFran.assignments[0].depends_on_work?.links).toEqual([{ url: 'https://github.com/o/r/pull/9' }])

    const forVic = await service.listForEvent(ids.vic, ids.review)
    expect(forVic.can_assign).toBe(false)
    expect((await rejection(service.listForEvent(ids.olga, ids.review))).status).toBe(404)
    expect((await rejection(service.assigneeOptions(ids.vic, ids.review))).code).toBe('ASSIGN_FORBIDDEN')
    const options = await service.assigneeOptions(ids.ethan, ids.review)
    expect(options.map((option) => option.user_id).sort()).toEqual([ids.ethan, ids.fran].sort())
  })

  it('TC-ORG-004-13: editors delete assignments; viewers cannot', async () => {
    const db = seedOrgDb()
    const service = new EventAssignmentService(db, now)
    const { assignment } = await service.assign(ids.ethan, ids.review, { assignee: ids.fran })
    expect((await rejection(service.remove(ids.vic, ids.review, assignment.id))).status).toBe(403)
    expect((await rejection(service.remove(ids.ethan, ids.job, assignment.id))).status).toBe(404)
    await service.remove(ids.fran, ids.review, assignment.id)
    expect(db.rows('event_assignments')).toHaveLength(0)
  })

  it('TC-ORG-004-14: the notifier can only emit in_app and push', () => {
    expect(allowedChannels(['email', 'sms', 'push', 'in_app', 'push'])).toEqual(['push', 'in_app'])
  })
})
