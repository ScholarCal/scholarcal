import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { inAppNotificationHref } from '@/lib/notifications/inApp'
import { dispatchDueNotifications, type ClaimedNotificationJob } from '@/lib/notifications/dispatchWorker'
import { deepLinkFromPushData } from '../../mobile/src/lib/deepLinks'
import { EventAssignmentService } from './assignments'
import { EventWorkService } from './work'
import { ids, seedOrgDb } from './assignmentsTestSeed'

const now = () => new Date('2026-12-22T12:00:00.000Z')

async function queuedRows() {
  const db = seedOrgDb()
  await new EventAssignmentService(db, now).assign(ids.ethan, ids.review, { assignee: ids.fran, depends_on_event_id: ids.job })
  await new EventWorkService(db, now).set(ids.ethan, ids.job, { status: 'done', links: ['https://github.com/o/r/pull/1'] })
  return db.notifications(ids.fran)
}

describe('ORG-004/005 notices open the event when tapped', () => {
  it('TC-ORG-011-24: in-app bell links event_assignment and event_work_item notices to the review event', async () => {
    const rows = await queuedRows()
    expect(new Set(rows.map((row) => row.entity_type))).toEqual(new Set(['event_assignment', 'event_work_item']))
    for (const row of rows) {
      expect(inAppNotificationHref(row.payload)).toBe(`/dashboard?event=${ids.review}`)
    }
  })

  it('TC-ORG-011-25: iOS push taps open the calendar on the review event; the web push worker opens payload.event_id', async () => {
    for (const row of (await queuedRows()).filter((entry) => entry.channel === 'push')) {
      expect(deepLinkFromPushData(row.payload)).toEqual({ tab: 'calendar', entityId: ids.review })
    }
    const worker = readFileSync(join(process.cwd(), 'public/push-sw.js'), 'utf8')
    expect(worker).toContain('data.event_id ? `/dashboard?event=${encodeURIComponent(data.event_id)}`')
  })

  it('TC-ORG-011-26: the dispatch worker delivers an event_assignment push with its event_id in the push data', async () => {
    const job: ClaimedNotificationJob = {
      id: 'queue-1', user_id: ids.fran, entity_type: 'event_assignment', channel: 'push',
      title: 'New assignment: Review billing PRs', body: 'Ethan assigned you…',
      payload: { kind: 'event_assignment', event_id: ids.review }, claim_token: '11111111-1111-4111-8111-111111111111',
    }
    const rpc = vi.fn(async (name: string) => (
      name === 'claim_notification_jobs' ? { data: [job], error: null }
        : name === 'complete_notification_job' ? { data: 'sent', error: null }
          : name === 'notification_claim_is_current' ? { data: true, error: null }
            : { data: null, error: null }
    ))
    const from = vi.fn((table: string) => table === 'user_settings'
      ? { select: () => ({ in: async () => ({ data: [{ user_id: ids.fran, notify_push: true }], error: null }) }) }
      : { select: () => ({ eq: () => ({ eq: () => ({ limit: async () => ({ data: [{ channel: 'web_push', provider: 'webpush', endpoint: 'https://push.test', p256dh: 'p', auth: 'a' }], error: null }) }) }) }) })
    const deliverPush = vi.fn(async () => ({ success: true, provider_message_id: 'm1', error: null, disable_subscription: false }))
    const result = await dispatchDueNotifications({ db: { rpc, from }, now: now(), dependencies: { deliverPush } })
    expect(result).toMatchObject({ sent: 1 })
    expect(deliverPush).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({ event_id: ids.review }),
    }))
  })
})
