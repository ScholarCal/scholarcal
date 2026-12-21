import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resyncSharedReminderTwins, syncEventReminderQueue } from './reminderQueue'
import { dispatchDueNotifications, type ClaimedNotificationJob } from './dispatchWorker'
import {
  DUPLICATE_REMINDER_CODE,
  findDuplicateReminderTwin,
  findPersonalTwin,
  normalizeReminderTitle,
} from '../../supabase/functions/_shared/reminderTwins'
import { fakeTwinDb } from './reminderTwinsFakeDb'

// REM-013: one reminder when an event is on both your calendar and a shared calendar.
const NOW = new Date('2026-11-19T12:00:00.000Z')
const START = '2026-11-19T21:00:00.000Z'
const END = '2026-11-19T22:15:00.000Z'
const USER = '0df3238d-6eb0-4845-a91f-0662fe5ef876'
const SHARED_CAL = 'a33e1d1e-652e-4767-8e14-43c0dad53d87'

function personal(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'personal-1', user_id: USER, title: 'Intro Data Science Analytics',
    start_time: START, end_time: END, status: 'confirmed', version: 1,
    reminder_schedule: [{ channel: 'push', offset_minutes: 30 }],
    shared_calendar_id: null, source: 'schedule_upload',
    ...overrides,
  }
}

function shared(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'shared-1', user_id: USER, title: 'Intro Data Science Analytics',
    start_time: START, end_time: END, status: 'confirmed', version: 1,
    reminder_schedule: [{ offset_minutes: 15 }],
    shared_calendar_id: SHARED_CAL, source: 'schedule_upload',
    ...overrides,
  }
}

describe('REM-013 title normalization', () => {
  it('TC-REM-013-01: trims, collapses whitespace and ignores case', () => {
    expect(normalizeReminderTitle('  Intro   Data\tScience  ANALYTICS ')).toBe('intro data science analytics')
    expect(normalizeReminderTitle(null)).toBe('')
  })
})

describe('REM-013 enqueue-time dedupe (syncEventReminderQueue)', () => {
  it('TC-REM-013-02: skips enqueuing the shared copy when the same user has a personal twin', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [personal(), shared()] })
    const result = await syncEventReminderQueue({ db, now: NOW, event: shared() })
    expect(plannedJobs('shared-1')).toEqual([])
    expect(result.created).toBe(0)
    expect(result.reason).toBe('duplicate_of_personal_event')
  })

  it('TC-REM-013-03: matches titles after normalization (case, spaces)', async () => {
    const { db, plannedJobs } = fakeTwinDb({
      events: [personal({ title: 'intro data  science analytics ' }), shared({ title: ' Intro Data Science Analytics' })],
    })
    await syncEventReminderQueue({ db, now: NOW, event: shared({ title: ' Intro Data Science Analytics' }) })
    expect(plannedJobs('shared-1')).toEqual([])
  })

  it('TC-REM-013-04: different start times are NOT deduped', async () => {
    const { db, plannedJobs } = fakeTwinDb({
      events: [personal({ start_time: '2026-11-19T21:30:00.000Z' }), shared()],
    })
    await syncEventReminderQueue({ db, now: NOW, event: shared() })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
  })

  it('TC-REM-013-05: a different title at the same time is NOT deduped', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [personal({ title: 'Office hours' }), shared()] })
    await syncEventReminderQueue({ db, now: NOW, event: shared() })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
  })

  it('TC-REM-013-06: a canceled personal copy does not suppress the shared one', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [personal({ status: 'canceled' }), shared()] })
    await syncEventReminderQueue({ db, now: NOW, event: shared() })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
  })

  it('TC-REM-013-07: another user\'s personal event never suppresses this user\'s shared reminder', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [personal({ user_id: 'hanna' }), shared()] })
    await syncEventReminderQueue({ db, now: NOW, event: shared() })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
  })

  it('TC-REM-013-08: personal-only and shared-only events both still remind', async () => {
    const personalOnly = fakeTwinDb({ events: [personal()] })
    await syncEventReminderQueue({ db: personalOnly.db, now: NOW, event: personal() })
    expect(personalOnly.plannedJobs('personal-1')).toEqual([
      expect.objectContaining({ channel: 'push', scheduled_for: '2026-11-19T20:30:00.000Z' }),
    ])

    const sharedOnly = fakeTwinDb({ events: [shared()] })
    await syncEventReminderQueue({ db: sharedOnly.db, now: NOW, event: shared() })
    expect(sharedOnly.plannedJobs('shared-1')).toEqual(expect.arrayContaining([
      expect.objectContaining({ scheduled_for: '2026-11-19T20:45:00.000Z' }),
    ]))
  })

  it('TC-REM-013-09: the personal copy keeps its own reminder settings when it wins', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [personal(), shared()] })
    await syncEventReminderQueue({ db, now: NOW, event: personal() })
    expect(plannedJobs('personal-1')).toEqual([
      expect.objectContaining({ channel: 'push', scheduled_for: '2026-11-19T20:30:00.000Z' }),
    ])
    // ...and its write re-syncs the shared copy, which ends with no jobs.
    expect(plannedJobs('shared-1')).toEqual([])
  })

  it('TC-REM-013-10: creating a personal copy re-syncs (cancels) the shared copy\'s jobs', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [shared()] })
    await syncEventReminderQueue({ db, now: NOW, event: shared() })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)

    const events = [shared(), personal()]
    const after = fakeTwinDb({ events })
    await syncEventReminderQueue({ db: after.db, now: NOW, event: personal() })
    expect(after.plannedJobs('shared-1')).toEqual([])
  })

  it('TC-REM-013-11: canceling the personal copy restores the shared copy\'s reminders', async () => {
    const canceled = personal({ status: 'canceled' })
    const { db, plannedJobs } = fakeTwinDb({ events: [canceled, shared()] })
    await syncEventReminderQueue({ db, now: NOW, event: canceled })
    expect(plannedJobs('personal-1')).toEqual([])
    expect(plannedJobs('shared-1')).toEqual(expect.arrayContaining([
      expect.objectContaining({ scheduled_for: '2026-11-19T20:45:00.000Z' }),
    ]))
  })

  it('TC-REM-013-12: moving the personal copy restores the shared copy left at the old time', async () => {
    const moved = personal({ start_time: '2026-11-20T21:00:00.000Z', end_time: '2026-11-20T22:15:00.000Z' })
    const { db, plannedJobs } = fakeTwinDb({ events: [moved, shared()] })
    await syncEventReminderQueue({
      db, now: NOW, event: moved,
      previous: { title: 'Intro Data Science Analytics', start_time: START },
    })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
  })

  it('TC-REM-013-13: renaming the personal copy restores the shared copy with the old title', async () => {
    const renamed = personal({ title: 'IDS lecture' })
    const { db, plannedJobs } = fakeTwinDb({ events: [renamed, shared()] })
    await syncEventReminderQueue({
      db, now: NOW, event: renamed,
      previous: { title: 'Intro Data Science Analytics', start_time: START },
    })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
  })

  it('TC-REM-013-14: looks up shared_calendar_id when the caller passed a partial event', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [personal(), shared()] })
    const { shared_calendar_id: _omit, ...partial } = shared()
    await syncEventReminderQueue({ db, now: NOW, event: partial as any })
    expect(plannedJobs('shared-1')).toEqual([])
  })

  it('TC-REM-013-15: a failed twin lookup fails open (the reminder is still queued)', async () => {
    const { db, plannedJobs } = fakeTwinDb({ events: [personal(), shared()], failUserEvents: 'boom' })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await syncEventReminderQueue({ db, now: NOW, event: shared() })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
    warn.mockRestore()
  })

  it('TC-REM-013-16: events with no reminder schedule skip the twin lookup entirely', async () => {
    const { db, queries } = fakeTwinDb({ events: [personal(), shared({ reminder_schedule: [] })] })
    await syncEventReminderQueue({ db, now: NOW, event: shared({ reminder_schedule: [] }) })
    expect(queries.filter((query) => query.table === 'user_events')).toEqual([])
  })
})

describe('REM-013 deleting the personal copy', () => {
  it('TC-REM-013-23: resyncSharedReminderTwins restores the shared copy once the personal row is gone', async () => {
    // The personal row was hard-deleted (schedule upload removal); only the shared copy remains.
    const { db, plannedJobs } = fakeTwinDb({ events: [shared()] })
    const result = await resyncSharedReminderTwins({
      db, userId: USER, now: NOW,
      keys: [{ title: 'intro data science analytics', start_time: START }],
      excludeIds: ['personal-1'],
    })
    expect(result.resynced).toBe(1)
    expect(plannedJobs('shared-1')).toEqual(expect.arrayContaining([
      expect.objectContaining({ scheduled_for: '2026-11-19T20:45:00.000Z' }),
    ]))
  })

  it('TC-REM-013-24: removing an uploaded schedule re-syncs shared twins of the deleted personal rows', () => {
    const route = readFileSync(join(process.cwd(), 'app/api/schedules/upload/route.ts'), 'utf8')
    expect(route).toContain(".select('id,title,start_time,shared_calendar_id')")
    const call = route.indexOf('await resyncSharedReminderTwins({')
    expect(call).toBeGreaterThan(route.indexOf("deleteEventsQuery.select("))
    expect(route.slice(call - 600, call)).toContain('row.shared_calendar_id == null')
  })
})

describe('REM-013 Devin round 1: every path that changes a personal twin restores the shared copy', () => {
  const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8')

  it('TC-REM-013-25: moving the personal copy onto a shared calendar restores the shared twin it was suppressing', async () => {
    // The former personal event now lives on shared calendar B; the twin on calendar A was suppressed.
    const moved = personal({ id: 'moved-1', shared_calendar_id: 'calendar-b' })
    const { db, plannedJobs } = fakeTwinDb({ events: [moved, shared()] })
    await syncEventReminderQueue({
      db, now: NOW, event: moved,
      previous: { title: 'Intro Data Science Analytics', start_time: START, shared_calendar_id: null },
    })
    expect(plannedJobs('shared-1')?.length).toBeGreaterThan(0)
  })

  it('TC-REM-013-26: an always-shared event with no previous calendar does not re-sync other shared copies', async () => {
    const other = shared({ id: 'shared-2' })
    const { db, plannedJobs } = fakeTwinDb({ events: [shared(), other] })
    await syncEventReminderQueue({ db, now: NOW, event: shared(), previous: { title: 'Intro Data Science Analytics', start_time: START } })
    expect(plannedJobs('shared-2')).toBeUndefined()
  })

  it('TC-REM-013-27: events PATCH passes the previous calendar and re-syncs on a calendar-only change', () => {
    const route = read('app/api/events/route.ts')
    expect(route).toContain('previous: { title: existing.title, start_time: existing.start_time, shared_calendar_id: existing.shared_calendar_id ?? null }')
    expect(route).toContain('|| rest.shared_calendar_id !== undefined')
  })

  it('TC-REM-013-28: canceling a recurring series restores the shared twins of its personal occurrences', () => {
    const route = read('app/api/events/route.ts')
    const fn = route.slice(route.indexOf('async function cancelRecurringOccurrences'), route.indexOf('export async function POST'))
    expect(fn).toContain(".select('id,title,start_time,shared_calendar_id')")
    expect(fn).toContain('await resyncSharedReminderTwins({ db, userId: ownerUserId, keys: personalKeys, excludeIds: childIds })')
  })

  it('TC-REM-013-29: assistant edits carry the pre-update key through commitEvent', () => {
    expect(read('app/api/assistant/confirm/route.ts')).toContain('previousReminderKey: existing')
    expect(read('lib/scheduling/commitEvent.ts')).toContain('payload.previousReminderKey ?? null')
  })

  it('TC-REM-013-30: feed updates and removed feed events restore shared twins', () => {
    const feed = read('lib/integrations/icalSubscriptions.ts')
    expect(feed).toContain(".select('title,start_time,shared_calendar_id')")
    expect(feed).toContain('before = lookup?.data ?? null')
    expect(feed).toContain('{ title: before.title, start_time: before.start_time }')
    expect(feed).toContain("await resyncSharedReminderTwins({ db: supabase, userId, keys: personalKeys, excludeIds: [row.user_event_id] })")
  })
})

describe('REM-013 shared helper', () => {
  it('TC-REM-013-17: findPersonalTwin only matches the same user\'s own calendar at the same instant', async () => {
    const { db } = fakeTwinDb({
      events: [
        personal({ id: 'p-other-user', user_id: 'someone-else' }),
        shared({ id: 'other-shared' }),
        personal({ id: 'p-offset', start_time: '2026-11-19T16:00:00-05:00' }),
      ],
    })
    await expect(findPersonalTwin(db, { userId: USER, title: 'INTRO data science analytics', startTime: START }))
      .resolves.toBe('p-offset')
  })

  it('TC-REM-013-18: findDuplicateReminderTwin ignores non-event jobs and personal events', async () => {
    const { db } = fakeTwinDb({ events: [personal(), shared()] })
    await expect(findDuplicateReminderTwin(db, { user_id: USER, payload: { kind: 'booking', event_id: 'shared-1' } })).resolves.toBeNull()
    await expect(findDuplicateReminderTwin(db, { user_id: USER, payload: { kind: 'event_reminder', event_id: 'personal-1' } })).resolves.toBeNull()
    await expect(findDuplicateReminderTwin(db, { user_id: USER, payload: { kind: 'event_reminder', event_id: 'shared-1' } }))
      .resolves.toEqual({ eventId: 'shared-1', twinEventId: 'personal-1' })
  })
})

function claimed(overrides: Partial<ClaimedNotificationJob> = {}): ClaimedNotificationJob {
  return {
    id: 'queue-shared', user_id: USER, entity_type: 'event', channel: 'in_app',
    title: 'Reminder: Intro Data Science Analytics', body: 'Intro Data Science Analytics starts in 15 minutes.',
    payload: { kind: 'event_reminder', event_id: 'shared-1', title: 'Intro Data Science Analytics', start_time: START },
    claim_token: '0df3238d-6eb0-4845-a91f-0662fe5ef876',
    expires_at: START,
    ...overrides,
  }
}

function dispatchDb(events: Record<string, unknown>[], jobs: ClaimedNotificationJob[]) {
  const fake = fakeTwinDb({
    events,
    rpcResult: (name) => {
      if (name === 'claim_notification_jobs') return { data: jobs, error: null }
      if (name === 'notification_claim_is_current') return { data: true, error: null }
      if (name === 'complete_notification_job') return { data: 'dead_letter', error: null }
      return { data: null, error: null }
    },
  })
  const from = fake.db.from
  fake.db.from = ((table: string) => {
    if (table === 'user_settings') {
      return { select: () => ({ in: async () => ({ data: [{ user_id: USER, notify_in_app: true, notify_push: true }], error: null }) }) }
    }
    return from(table)
  }) as any
  return fake
}

describe('REM-013 dispatch-time safety net (dispatchWorker)', () => {
  it('TC-REM-013-19: settles an already-queued shared duplicate as NOTIFICATION_DUPLICATE_SUPPRESSED', async () => {
    const { db, rpcCalls } = dispatchDb([personal(), shared()], [claimed()])
    const summary = await dispatchDueNotifications({ db, now: NOW })
    const settle = rpcCalls.find((call) => call.name === 'complete_notification_job')
    expect(settle?.args).toEqual(expect.objectContaining({
      p_success: false,
      p_retryable: false,
      p_error_code: DUPLICATE_REMINDER_CODE,
    }))
    expect(summary.sent).toBe(0)
  })

  it('TC-REM-013-20: still sends the personal copy and shared-only events', async () => {
    const personalJob = claimed({ id: 'queue-personal', payload: { kind: 'event_reminder', event_id: 'personal-1' } })
    const a = dispatchDb([personal(), shared()], [personalJob])
    await dispatchDueNotifications({ db: a.db, now: NOW })
    expect(a.rpcCalls.find((call) => call.name === 'complete_notification_job')?.args)
      .toEqual(expect.objectContaining({ p_success: true }))

    const b = dispatchDb([shared()], [claimed()])
    await dispatchDueNotifications({ db: b.db, now: NOW })
    expect(b.rpcCalls.find((call) => call.name === 'complete_notification_job')?.args)
      .toEqual(expect.objectContaining({ p_success: true }))
  })

  it('TC-REM-013-21: a different start time is not suppressed at dispatch', async () => {
    const { db, rpcCalls } = dispatchDb([personal({ start_time: '2026-11-19T22:00:00.000Z' }), shared()], [claimed()])
    await dispatchDueNotifications({ db, now: NOW })
    expect(rpcCalls.find((call) => call.name === 'complete_notification_job')?.args)
      .toEqual(expect.objectContaining({ p_success: true }))
  })
})

describe('REM-013 dispatch-time safety net (reminders-dispatch edge function)', () => {
  const source = readFileSync(join(process.cwd(), 'supabase/functions/reminders-dispatch/index.ts'), 'utf8')

  it('TC-REM-013-22: uses the shared twin rule and settles duplicates before quiet hours and delivery', () => {
    expect(source).toContain("from '../_shared/reminderTwins.ts'")
    const check = source.indexOf('findDuplicateReminderTwin(')
    const quietHours = source.indexOf('row.channel !== \'in_app\' && settings?.quiet_hours_enabled')
    const delivery = source.indexOf('deliverPushSubscription(subscription as')
    expect(check).toBeGreaterThan(0)
    expect(check).toBeLessThan(quietHours)
    expect(check).toBeLessThan(delivery)
    const block = source.slice(check, quietHours)
    expect(block).toContain('DUPLICATE_REMINDER_CODE')
    expect(block).toContain('p_retryable: false')
    expect(block).toContain("rpc('complete_notification_job'")
  })
})
