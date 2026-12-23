import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { EventAssignmentService } from './assignments'
import { noticeAssignedEventMove } from './assignmentsMoveNotice'
import { ids, seedOrgDb } from './assignmentsTestSeed'

const now = () => new Date('2026-12-22T12:00:00.000Z')
const before = { start_time: '2026-12-23T20:00:00.000Z', end_time: '2026-12-23T21:00:00.000Z' }
const moved = { id: ids.review, title: 'Review billing PRs', start_time: '2026-12-24T15:00:00.000Z', end_time: '2026-12-24T16:00:00.000Z', version: 4 }

async function assignedDb() {
  const db = seedOrgDb()
  await new EventAssignmentService(db, now).assign(ids.ethan, ids.review, { assignee: ids.fran })
  db.tables.notification_queue = []
  db.tables.user_settings.push({ user_id: ids.ethan, timezone: 'America/New_York' })
  return db
}

describe('ORG-006 move notice to the assigner', () => {
  it('TC-ORG-006-01: a move by the assignee queues ONE in-app notice to the assigner naming who moved it and the new time', async () => {
    const db = await assignedDb()
    const result = await noticeAssignedEventMove({ previous: before, updated: moved, movedBy: ids.fran }, { db })
    expect(result.queued).toBe(1)
    const rows = db.notifications(ids.ethan)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ channel: 'in_app', entity_type: 'event_assignment' })
    expect(rows[0].title).toBe('Fran Dumary moved "Review billing PRs"')
    expect(rows[0].body).toContain('10:00 AM')
    expect(rows[0].payload).toMatchObject({ event_id: ids.review, moved_by: ids.fran })
    expect(db.notifications().some((row) => row.channel !== 'in_app')).toBe(false)

    // A retried PATCH for the same version adds nothing.
    await noticeAssignedEventMove({ previous: before, updated: moved, movedBy: ids.fran }, { db })
    expect(db.notifications(ids.ethan)).toHaveLength(1)
  })

  it('TC-ORG-006-02: a move by the assigner themselves gives no notice', async () => {
    const db = await assignedDb()
    expect((await noticeAssignedEventMove({ previous: before, updated: moved, movedBy: ids.ethan }, { db })).queued).toBe(0)
    expect(db.notifications()).toHaveLength(0)
  })

  it('TC-ORG-006-03: one notice per assigner even with several assignments; title-only edits give none', async () => {
    const db = await assignedDb()
    await new EventAssignmentService(db, now).assign(ids.ethan, ids.review, { assignee: ids.fran, role: 'attendee' })
    db.tables.notification_queue = []
    await noticeAssignedEventMove({ previous: before, updated: moved, movedBy: ids.fran }, { db })
    expect(db.notifications(ids.ethan)).toHaveLength(1)

    const quiet = await assignedDb()
    quiet.calls = []
    await noticeAssignedEventMove({ previous: before, updated: { ...moved, ...before }, movedBy: ids.fran }, { db: quiet })
    expect(quiet.calls).toEqual([])
  })

  it('TC-ORG-006-04: an event without assignments costs exactly one lookup on event_assignments', async () => {
    const db = seedOrgDb()
    const result = await noticeAssignedEventMove({ previous: before, updated: { ...moved, id: ids.job }, movedBy: ids.fran }, { db })
    expect(result.queued).toBe(0)
    expect(db.calls).toEqual([{ table: 'event_assignments', op: 'select' }])
  })

  it('TC-ORG-006-05: best-effort: a failing database never throws', async () => {
    const db = await assignedDb()
    db.failOn.set('event_assignments:select', 'boom')
    await expect(noticeAssignedEventMove({ previous: before, updated: moved, movedBy: ids.fran }, { db })).resolves.toMatchObject({ queued: 0, error: 'boom' })
    const broken = { from: () => { throw new Error('no db') } }
    await expect(noticeAssignedEventMove({ previous: before, updated: moved, movedBy: ids.fran }, { db: broken })).resolves.toMatchObject({ queued: 0 })
  })

  it('TC-ORG-006-06: the session PATCH calls the helper after the write, and the public PATCH delegates to it', () => {
    const root = process.cwd()
    const session = readFileSync(join(root, 'app/api/events/route.ts'), 'utf8')
    const patch = session.slice(session.indexOf('export async function PATCH'), session.indexOf('export async function DELETE'))
    const call = patch.indexOf('await noticeAssignedEventMove({ previous: existing, updated, movedBy: user.id })')
    expect(call).toBeGreaterThan(patch.indexOf("code: 'EVENT_VERSION_CONFLICT'"))
    const publicRoute = readFileSync(join(root, 'app/api/public/v1/events/[eventId]/route.ts'), 'utf8')
    expect(publicRoute).toContain("PATCH as updateEvent } from '@/app/api/events/route'")
    expect(publicRoute).toMatch(/delegate\(updateEvent,/)
  })
})
