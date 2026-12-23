import { describe, expect, it } from 'vitest'
import { EventAssignmentService } from './assignments'
import { AssignmentError } from './assignmentsAccess'
import { EventWorkService, normalizeWorkLinks } from './work'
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

async function seededReview() {
  const db = seedOrgDb()
  const { assignment } = await new EventAssignmentService(db, now).assign(ids.ethan, ids.review, {
    assignee: ids.fran, instructions: 'Review PRs and comments', depends_on_event_id: ids.job,
  })
  db.tables.notification_queue = []
  return { db, assignment }
}

const PRS = ['https://github.com/ethanrxla/smartcalendar/pull/301', 'https://github.com/ethanrxla/smartcalendar/pull/302']

describe('ORG-005 work status hand-off', () => {
  it('TC-ORG-005-01: done readies the waiting review and sends ONE in-app + push "Ready for review" with title, summary and links', async () => {
    const { db, assignment } = await seededReview()
    const result = await new EventWorkService(db, now).set(ids.ethan, ids.job, {
      status: 'done', summary: 'Refactor merged behind a flag.', links: PRS, job_ref: 'codex-1234',
    })
    expect(result.readied).toBe(1)
    expect(result.work).toMatchObject({ status: 'done', job_ref: 'codex-1234', completed_at: now().toISOString(), updated_by: ids.ethan })
    expect(db.rows('event_assignments')[0]).toMatchObject({ id: assignment.id, status: 'ready', ready_at: now().toISOString() })

    const rows = db.notifications(ids.fran)
    expect(rows.map((row) => row.channel).sort()).toEqual(['in_app', 'push'])
    for (const row of rows) {
      expect(row.entity_type).toBe('event_work_item')
      expect(row.title).toBe('Ready for review: Codex: billing refactor')
      expect(row.body).toContain('Refactor merged behind a flag.')
      expect(row.body).toContain(PRS[0])
      expect(row.body).toContain(PRS[1])
      expect(row.payload).toMatchObject({ event_id: ids.review, work_event_id: ids.job, assignment_id: assignment.id })
      expect(row.idempotency_key).toBe(`work-ready:${assignment.id}:${row.channel}`)
    }
  })

  it('TC-ORG-005-02: repeating the same done call notifies nobody twice', async () => {
    const { db } = await seededReview()
    const service = new EventWorkService(db, now)
    await service.set(ids.ethan, ids.job, { status: 'done', links: PRS })
    const again = await service.set(ids.ethan, ids.job, { status: 'done', links: PRS })
    expect(again.readied).toBe(0)
    expect(db.notifications(ids.fran)).toHaveLength(2)

    // Even a reopen + done again keeps it to one notice per reviewer.
    await service.set(ids.ethan, ids.job, { status: 'in_progress' })
    await service.set(ids.ethan, ids.job, { status: 'done' })
    expect(db.notifications(ids.fran)).toHaveLength(2)
  })

  it('TC-ORG-005-03: duplicate waiting rows that slip past the status filter are still deduped by the idempotency key', async () => {
    const { db, assignment } = await seededReview()
    db.rows('notification_queue').push({ user_id: ids.fran, channel: 'in_app', idempotency_key: `work-ready:${assignment.id}:in_app` })
    await new EventWorkService(db, now).set(ids.ethan, ids.job, { status: 'done' })
    expect(db.notifications(ids.fran).filter((row) => row.channel === 'in_app')).toHaveLength(1)
  })

  it('TC-ORG-005-09: a done call that failed partway is repaired by repeating it', async () => {
    const { db, assignment } = await seededReview()
    const service = new EventWorkService(db, now)
    db.failOn.set('event_assignments:update', 'transient')
    await expect(service.set(ids.ethan, ids.job, { status: 'done', links: PRS })).rejects.toThrow('transient')
    expect(db.rows('event_work_items')[0]).toMatchObject({ status: 'done' })
    expect(db.notifications(ids.fran)).toHaveLength(0)
    db.failOn.delete('event_assignments:update')
    const retry = await service.set(ids.ethan, ids.job, { status: 'done', links: PRS })
    expect(retry.readied).toBe(1)
    expect(db.rows('event_assignments')[0]).toMatchObject({ id: assignment.id, status: 'ready' })
    expect(db.notifications(ids.fran)).toHaveLength(2)
  })

  it('TC-ORG-005-10: a ready-for-review notice that failed to queue is sent on the next done call, once', async () => {
    const { db } = await seededReview()
    const service = new EventWorkService(db, now)
    db.failOn.set('notification_queue:upsert', 'queue down')
    const first = await service.set(ids.ethan, ids.job, { status: 'done', links: PRS })
    expect(first.readied).toBe(1)
    expect(db.notifications(ids.fran)).toHaveLength(0)
    db.failOn.delete('notification_queue:upsert')
    await service.set(ids.ethan, ids.job, { status: 'done', links: PRS })
    await service.set(ids.ethan, ids.job, { status: 'done', links: PRS })
    expect(db.notifications(ids.fran)).toHaveLength(2)
  })

  it('TC-ORG-005-04: non-done statuses ready nobody; reviews already in progress are left alone', async () => {
    const { db, assignment } = await seededReview()
    const service = new EventWorkService(db, now)
    await service.set(ids.ethan, ids.job, { status: 'in_progress' })
    await service.set(ids.ethan, ids.job, { status: 'failed', summary: 'tests red' })
    expect(db.rows('event_assignments')[0].status).toBe('waiting')
    expect(db.notifications()).toHaveLength(0)

    await new EventAssignmentService(db, now).setMyStatus(ids.fran, assignment.id, 'in_progress')
    await service.set(ids.ethan, ids.job, { status: 'done' })
    expect(db.rows('event_assignments')[0].status).toBe('in_progress')
    expect(db.notifications()).toHaveLength(0)
  })

  it('TC-ORG-005-05: links must be http(s), are deduped and capped at 20', async () => {
    expect(normalizeWorkLinks([PRS[0], `${PRS[0]}`, { url: PRS[1], label: 'PR 302' }])).toEqual([
      { url: PRS[0] }, { url: PRS[1], label: 'PR 302' },
    ])
    for (const bad of ['javascript:alert(1)', 'ftp://example.com/x', 'not a url', 'https://user:pw@example.com/']) {
      expect(() => normalizeWorkLinks([bad])).toThrow(AssignmentError)
    }
    expect(() => normalizeWorkLinks(Array.from({ length: 21 }, (_, i) => `https://example.com/${i}`))).toThrow(/At most 20/)
    const { db } = await seededReview()
    const error = await rejection(new EventWorkService(db, now).set(ids.ethan, ids.job, { status: 'done', links: ['javascript:alert(1)'] }))
    expect(error.code).toBe('INVALID_LINK')
    expect(db.rows('event_work_items')).toHaveLength(0)
    expect(db.notifications()).toHaveLength(0)
  })

  it('TC-ORG-005-06: viewers and outsiders cannot set work; an org editor can', async () => {
    const { db } = await seededReview()
    const service = new EventWorkService(db, now)
    expect((await rejection(service.set(ids.vic, ids.job, { status: 'done' }))).code).toBe('WORK_FORBIDDEN')
    expect((await rejection(service.set(ids.olga, ids.job, { status: 'done' }))).status).toBe(404)
    const byFran = await service.set(ids.fran, ids.job, { status: 'in_progress' })
    expect(byFran.work.updated_by).toBe(ids.fran)
  })

  it('TC-ORG-005-07: the owner sets work on a personal event, with no dependent notices; others get 404', async () => {
    const db = seedOrgDb()
    // A stray row pointing at the personal event must not be readied: personal events have no reviewers.
    db.rows('event_assignments').push({ id: 'stray', event_id: ids.review, organization_id: ids.orgA, assignee_user_id: ids.fran, assigned_by: ids.ethan, role: 'reviewer', depends_on_event_id: ids.personal, status: 'waiting' })
    const service = new EventWorkService(db, now)
    const result = await service.set(ids.ethan, ids.personal, { status: 'done', links: PRS })
    expect(result.work.status).toBe('done')
    expect(result.readied).toBe(0)
    expect(db.rows('event_assignments')[0].status).toBe('waiting')
    expect(db.notifications()).toHaveLength(0)
    expect((await rejection(service.set(ids.fran, ids.personal, { status: 'done' }))).status).toBe(404)
    expect(await service.get(ids.ethan, ids.personal)).toMatchObject({ status: 'done' })
  })

  it('TC-ORG-005-08: keeps links and summary when a later call omits them', async () => {
    const db = seedOrgDb()
    const service = new EventWorkService(db, now)
    await service.set(ids.ethan, ids.job, { status: 'in_progress', summary: 'started', links: PRS })
    const next = await service.set(ids.ethan, ids.job, { status: 'done' })
    expect(next.work.summary).toBe('started')
    expect(next.work.links.map((link) => link.url)).toEqual(PRS)
  })
})
