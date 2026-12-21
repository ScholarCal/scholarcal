import { beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizeReminderSchedule, syncEventReminderQueue } from './reminderQueue'

function reminderDb(settings: Record<string, unknown> = {}) {
  const maybeSingle = vi.fn(async () => ({
    data: {
      notify_in_app: true,
      notify_email: false,
      notify_push: true,
      notify_sms: false,
      timezone: 'America/Jamaica',
      ...settings,
    },
    error: null,
  }))
  const rpc = vi.fn(async (_name: string, args: any) => ({
    data: { planned: args.p_jobs.length, cancelled: 1 },
    error: null,
  }))
  return {
    db: {
      rpc,
      from: vi.fn((table: string) => {
        if (table !== 'user_settings') throw new Error(`unexpected table ${table}`)
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({ maybeSingle })),
          })),
        }
      }),
    },
    rpc,
  }
}

describe('syncEventReminderQueue', () => {
  beforeEach(() => vi.clearAllMocks())

  it('queues a zero-minute reminder at event start with a truthful label', async () => {
    const { db, rpc } = reminderDb()
    const result = await syncEventReminderQueue({
      db,
      now: new Date('2026-03-16T12:00:00.000Z'),
      event: {
        id: 'event-now', user_id: 'user-1', title: 'hi KK',
        start_time: '2026-03-16T14:00:00.000Z',
        end_time: '2026-03-16T14:05:00.000Z',
        reminder_schedule: [{ offset_minutes: 0 }],
      },
    })
    expect(result.created).toBe(2)
    expect(rpc).toHaveBeenCalledWith('sync_event_notification_jobs', expect.objectContaining({
      p_jobs: expect.arrayContaining([expect.objectContaining({
        scheduled_for: '2026-03-16T14:00:00.000Z',
        expires_at: '2026-03-16T14:01:00.000Z',
        body: 'hi KK starts now.',
      })]),
    }))
  })

  it('TC-NOTIF-QUEUE-01: atomically plans in-app and push jobs', async () => {
    const { db, rpc } = reminderDb()
    const result = await syncEventReminderQueue({
      db,
      now: new Date('2026-03-16T12:00:00.000Z'),
      event: {
        id: 'event-1',
        user_id: 'user-1',
        title: 'Biology Lecture',
        start_time: '2026-03-16T14:00:00.000Z',
        end_time: '2026-03-16T15:00:00.000Z',
        status: 'confirmed',
        version: 3,
        reminder_schedule: [{ offset_minutes: 30 }],
      },
    })

    expect(result.created).toBe(2)
    expect(rpc).toHaveBeenCalledWith('sync_event_notification_jobs', expect.objectContaining({
      p_event_version: 3,
      p_jobs: expect.arrayContaining([
        expect.objectContaining({ channel: 'in_app', scheduled_for: '2026-03-16T13:30:00.000Z' }),
        expect.objectContaining({ channel: 'push', scheduled_for: '2026-03-16T13:30:00.000Z' }),
      ]),
    }))
  })

  it('TC-NOTIF-QUEUE-01b: a default reminder emails a user who enabled email', async () => {
    // Regression: email was only reachable via an explicit channel:'email'
    // entry, so the settings toggle claimed email reminders were on while
    // default reminders never queued one.
    const { db, rpc } = reminderDb({ notify_email: true })
    await syncEventReminderQueue({
      db,
      now: new Date('2026-03-16T12:00:00.000Z'),
      event: {
        id: 'event-1',
        user_id: 'user-1',
        title: 'Biology Lecture',
        start_time: '2026-03-16T14:00:00.000Z',
        status: 'confirmed',
        reminder_schedule: [{ offset_minutes: 30 }],
      },
    })

    expect(rpc).toHaveBeenCalledWith('sync_event_notification_jobs', expect.objectContaining({
      p_jobs: expect.arrayContaining([
        expect.objectContaining({ channel: 'email' }),
      ]),
    }))
  })

  it('TC-NOTIF-QUEUE-01c: every selected time maps to every enabled channel object', async () => {
    const { db, rpc } = reminderDb({
      notify_email: true,
      notify_sms: true,
      phone_number: '+16507194643',
      phone_verified_at: '2026-08-03T12:00:00.000Z',
      sms_opt_out_at: null,
    })
    await syncEventReminderQueue({
      db,
      now: new Date('2026-08-03T12:00:00.000Z'),
      event: {
        id: 'event-all-options',
        user_id: 'user-1',
        title: 'Final exam',
        start_time: '2026-08-06T14:00:00.000Z',
        reminder_schedule: [10, 30, 60, 1440].map((offset_minutes) => ({ offset_minutes })),
      },
    })

    const jobs = rpc.mock.calls[0][1].p_jobs
    expect(jobs).toHaveLength(16)
    for (const offset of [10, 30, 60, 1440]) {
      expect(jobs
        .filter((job: any) => job.payload.offset_minutes === offset)
        .map((job: any) => job.channel))
        .toEqual(['in_app', 'push', 'email', 'sms'])
    }
  })

  it('TC-NOTIF-QUEUE-02: cancellation sends an empty plan that invalidates old jobs', async () => {
    const { db, rpc } = reminderDb()
    const result = await syncEventReminderQueue({
      db,
      event: {
        id: 'event-2',
        user_id: 'user-1',
        title: 'Finished task',
        start_time: '2026-03-18T14:00:00.000Z',
        status: 'completed',
        reminder_schedule: [{ offset_minutes: 10 }],
      },
    })

    expect(result).toMatchObject({ cancelled_only: true, reason: 'inactive_event' })
    expect(rpc).toHaveBeenCalledWith('sync_event_notification_jobs', expect.objectContaining({ p_jobs: [] }))
  })

  it('TC-NOTIF-QUEUE-03: derives stable idempotency keys across retries', async () => {
    const { db, rpc } = reminderDb({ notify_push: false })
    const event = {
      id: 'event-3',
      user_id: 'user-1',
      title: 'Stable reminder',
      start_time: '2026-03-18T14:00:00.000Z',
      version: 2,
      reminder_schedule: [{ offset_minutes: 10 }],
    }

    await syncEventReminderQueue({ db, event, now: new Date('2026-03-16T12:00:00Z') })
    await syncEventReminderQueue({ db, event, now: new Date('2026-03-16T12:05:00Z') })

    const first = rpc.mock.calls[0][1].p_jobs[0].idempotency_key
    const second = rpc.mock.calls[1][1].p_jobs[0].idempotency_key
    expect(first).toBe(second)
    expect(first).not.toContain('2026-03-16T12:')
  })

  it('TC-NOTIF-QUEUE-04: reads legacy text and minutes_before safely', () => {
    expect(normalizeReminderSchedule('[{"minutes_before":30},{"offset_minutes":10,"channel":"in_app"}]'))
      .toEqual([
        { offset_minutes: 30 },
        { offset_minutes: 10, channel: 'in_app' },
      ])
    expect(normalizeReminderSchedule('not-json')).toEqual([])
  })

  it('TC-NOTIF-QUEUE-05: an explicit in-app rule does not fan out to push', async () => {
    const { db, rpc } = reminderDb()
    await syncEventReminderQueue({
      db,
      now: new Date('2026-03-16T12:00:00Z'),
      event: {
        id: 'event-4',
        user_id: 'user-1',
        title: 'Private channel',
        start_time: '2026-03-18T14:00:00.000Z',
        reminder_schedule: [{ offset_minutes: 10, channel: 'in_app' }],
      },
    })
    expect(rpc.mock.calls[0][1].p_jobs.map((job: any) => job.channel)).toEqual(['in_app'])
  })

  it('TC-NOTIF-QUEUE-06: plans 09:00 on an all-day event day in the user timezone', async () => {
    const { db, rpc } = reminderDb({ notify_push: false })
    await syncEventReminderQueue({
      db,
      now: new Date('2026-07-15T12:00:00Z'),
      event: {
        id: 'birthday-1',
        user_id: 'user-1',
        title: "Justin's birthday",
        start_time: '2026-07-23T05:00:00.000Z',
        end_time: '2026-07-24T05:00:00.000Z',
        all_day: true,
        timezone: 'America/Jamaica',
        reminder_schedule: [{ local_time: '09:00', day_relation: 'event_day' }],
      },
    })

    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_rules: [expect.objectContaining({ kind: 'local_time', local_time: '09:00' })],
      p_jobs: [expect.objectContaining({
        channel: 'in_app',
        scheduled_for: '2026-07-23T14:00:00.000Z',
        expires_at: '2026-07-24T05:00:00.000Z',
      })],
    })
  })

  it('TC-NOTIF-QUEUE-07: plans SMS only for a verified, enabled, non-opted-out number', async () => {
    const { db, rpc } = reminderDb({
      notify_sms: true,
      phone_number: '+16507194643',
      phone_verified_at: '2026-08-03T12:00:00.000Z',
      sms_opt_out_at: null,
    })
    await syncEventReminderQueue({
      db,
      now: new Date('2026-08-03T12:00:00.000Z'),
      event: {
        id: 'event-sms-1',
        user_id: 'user-1',
        title: 'Study session',
        start_time: '2026-08-03T14:00:00.000Z',
        reminder_schedule: [{ offset_minutes: 30, channel: 'sms' }],
      },
    })
    expect(rpc.mock.calls[0][1].p_jobs).toEqual([
      expect.objectContaining({ channel: 'sms' }),
    ])
  })

  it('TC-NOTIF-QUEUE-08: never queues SMS for an unverified number', async () => {
    const { db, rpc } = reminderDb({
      notify_sms: true,
      phone_number: '+16507194643',
      phone_verified_at: null,
      sms_opt_out_at: null,
    })
    await syncEventReminderQueue({
      db,
      now: new Date('2026-08-03T12:00:00.000Z'),
      event: {
        id: 'event-sms-2',
        user_id: 'user-1',
        title: 'Study session',
        start_time: '2026-08-03T14:00:00.000Z',
        reminder_schedule: [{ offset_minutes: 30, channel: 'sms' }],
      },
    })
    expect(rpc.mock.calls[0][1].p_jobs).toEqual([])
  })

  it('TC-NOTIF-QUEUE-09: the synced-event switch suppresses provider events only', async () => {
    const { db, rpc } = reminderDb({ synced_event_reminders: false })
    const baseEvent = {
      id: 'event-synced-off',
      user_id: 'user-1',
      title: 'Google meeting',
      start_time: '2026-08-06T14:00:00.000Z',
      reminder_schedule: [{ offset_minutes: 30 }],
    }

    const synced = await syncEventReminderQueue({
      db,
      now: new Date('2026-08-03T12:00:00.000Z'),
      event: { ...baseEvent, source: 'google' },
    })
    expect(synced).toMatchObject({ created: 0, reason: 'synced_reminders_disabled' })
    expect(rpc.mock.calls[0][1].p_jobs).toEqual([])

    await syncEventReminderQueue({
      db,
      now: new Date('2026-08-03T12:00:00.000Z'),
      event: { ...baseEvent, id: 'event-personal', source: 'ai' },
    })
    expect(rpc.mock.calls[1][1].p_jobs).toHaveLength(2)
  })

  it('TC-NOTIF-QUEUE-10: a missed default offset does not fire immediately', async () => {
    const { db, rpc } = reminderDb()
    await syncEventReminderQueue({
      db,
      now: new Date('2026-08-03T12:00:00.000Z'),
      event: {
        id: 'event-too-close',
        user_id: 'user-1',
        title: 'Starting soon',
        start_time: '2026-08-03T12:05:00.000Z',
        reminder_schedule: [{ offset_minutes: 30 }],
      },
    })

    expect(rpc.mock.calls[0][1].p_jobs).toEqual([])
  })
})
