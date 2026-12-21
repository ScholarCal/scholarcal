import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { commitEvent } from './commitEvent'
import { expandCoreRecurrence } from './recurrence'

type StoredEvent = {
  id: string
  user_id: string
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  status: string
  all_day: boolean
  recurrence_rule: string | null
  version: number
  color?: string | null
  reminder_schedule?: unknown
}

const USER_ID = '11111111-1111-4111-8111-111111111111'

/**
 * Small in-memory Supabase seam for the canonical event + reminder boundary.
 * It deliberately runs the real commitEvent and reminder planner code: only
 * persistence and the atomic database RPC are replaced.
 */
function schedulingDb(existing?: StoredEvent) {
  const inserted: Array<{ table: string; payload: any }> = []
  const updated: Array<{ table: string; payload: any }> = []
  const rpc = vi.fn(async (_name: string, args: any) => ({
    data: { planned: args.p_jobs.length, cancelled: 0 },
    error: null,
  }))

  const from = vi.fn((table: string) => {
    let action: 'select' | 'insert' | 'update' = 'select'
    let payload: any
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      neq: vi.fn(() => chain),
      in: vi.fn(() => chain),
      lt: vi.fn(() => chain),
      gt: vi.fn(() => chain),
      insert: vi.fn((value: any) => {
        action = 'insert'
        payload = value
        inserted.push({ table, payload: value })
        return chain
      }),
      update: vi.fn((value: any) => {
        action = 'update'
        payload = value
        updated.push({ table, payload: value })
        return chain
      }),
      single: vi.fn(async () => {
        if (table !== 'user_events' || action !== 'insert') return { data: null, error: null }
        return {
          data: {
            id: 'birthday-event',
            version: 1,
            user_id: USER_ID,
            ...payload,
          },
          error: null,
        }
      }),
      maybeSingle: vi.fn(async () => {
        if (table === 'user_settings') {
          return {
            data: {
              notify_in_app: true,
              notify_email: false,
              notify_push: false,
              notify_sms: false,
              timezone: 'America/Jamaica',
            },
            error: null,
          }
        }
        if (table === 'user_events' && action === 'update' && existing) {
          return { data: { ...existing, ...payload }, error: null }
        }
        return { data: null, error: null }
      }),
      then: (resolve: (result: any) => unknown) => {
        const result = table === 'user_events' && action === 'select'
          ? { data: [], error: null }
          : { data: null, error: null }
        return Promise.resolve(result).then(resolve)
      },
    }
    return chain
  })

  return { db: { from, rpc } as any, from, inserted, updated, rpc }
}

describe('testing report scheduling acceptance cases', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-15T16:00:00.000Z'))
  })

  afterEach(() => vi.useRealTimers())

  it('REPORT-BIRTHDAY-01: persists the July 30 all-day birthday and enqueues its 09:00 local reminder', async () => {
    const harness = schedulingDb()
    const result = await commitEvent(harness.db, {
      userId: USER_ID,
      commandId: '22222222-2222-4222-8222-222222222222',
      title: "Justin's birthday",
      start_time: '2026-07-30T05:00:00.000Z',
      end_time: '2026-07-31T05:00:00.000Z',
      all_day: true,
      timezone: 'America/Jamaica',
      reminder_schedule: [{
        local_time: '09:00',
        day_relation: 'event_day',
        timezone: 'America/Jamaica',
      }],
      source: 'ai',
    })

    expect(result).toMatchObject({
      success: true,
      eventId: 'birthday-event',
      reminderError: null,
      event: { all_day: true },
    })
    expect(harness.inserted.find((call) => call.table === 'user_events')?.payload).toMatchObject({
      title: "Justin's birthday",
      all_day: true,
      start_time: '2026-07-30T05:00:00.000Z',
      end_time: '2026-07-31T05:00:00.000Z',
      reminder_schedule: [{
        local_time: '09:00',
        day_relation: 'event_day',
        timezone: 'America/Jamaica',
      }],
    })
    expect(harness.rpc).toHaveBeenCalledWith('sync_event_notification_jobs', expect.objectContaining({
      p_event_id: 'birthday-event',
      p_jobs: [expect.objectContaining({
        channel: 'in_app',
        scheduled_for: '2026-07-30T14:00:00.000Z',
        expires_at: '2026-07-31T05:00:00.000Z',
        payload: expect.objectContaining({
          event_id: 'birthday-event',
          local_time: '09:00',
          timezone: 'America/Jamaica',
        }),
      })],
    }))
  })

  it('REPORT-RECURRENCE-01: expands every Monday and Friday in August, 9–11 PM, to nine events', () => {
    const occurrences = expandCoreRecurrence({
      firstDate: '2026-08-03',
      startTime: '21:00',
      endTime: '23:00',
      timezone: 'America/Jamaica',
      allDay: false,
      recurrenceRule: 'FREQ=WEEKLY;BYDAY=MO,FR;UNTIL=20260831',
    })

    expect(occurrences).toHaveLength(9)
    expect(occurrences.map((occurrence) => occurrence.date)).toEqual([
      '2026-08-03', '2026-08-07', '2026-08-10', '2026-08-14', '2026-08-17',
      '2026-08-21', '2026-08-24', '2026-08-28', '2026-08-31',
    ])
    expect(occurrences.every((occurrence) => (
      new Date(occurrence.end_time).getTime() - new Date(occurrence.start_time).getTime()
    ) === 2 * 60 * 60_000)).toBe(true)
  })

  it('REPORT-ENRICH-01: updates color and a 30-minute reminder on the same event ID without inserting', async () => {
    const existing: StoredEvent = {
      id: '33333333-3333-4333-8333-333333333333',
      user_id: USER_ID,
      title: 'Registration Session',
      description: null,
      location: null,
      start_time: '2026-07-23T05:00:00.000Z',
      end_time: '2026-07-24T05:00:00.000Z',
      status: 'confirmed',
      all_day: true,
      recurrence_rule: null,
      version: 4,
      color: null,
      reminder_schedule: [],
    }
    const harness = schedulingDb(existing)
    const result = await commitEvent(harness.db, {
      userId: USER_ID,
      eventId: existing.id,
      expectedVersion: existing.version,
      commandId: '44444444-4444-4444-8444-444444444444',
      title: existing.title,
      start_time: existing.start_time,
      end_time: existing.end_time,
      all_day: true,
      timezone: 'America/Jamaica',
      color: '#ef4444',
      reminder_schedule: [{ offset_minutes: 30 }],
      source: 'ai',
    })

    expect(result).toMatchObject({
      success: true,
      eventId: existing.id,
      event: { id: existing.id, color: '#ef4444', version: 5 },
    })
    expect(harness.inserted.filter((call) => call.table === 'user_events')).toHaveLength(0)
    expect(harness.updated.filter((call) => call.table === 'user_events')).toHaveLength(1)
    expect(harness.updated.find((call) => call.table === 'user_events')?.payload).toMatchObject({
      color: '#ef4444',
      reminder_schedule: [{ offset_minutes: 30 }],
      version: 5,
    })
    expect(harness.rpc).toHaveBeenCalledWith('sync_event_notification_jobs', expect.objectContaining({
      p_event_id: existing.id,
      p_event_version: 5,
      p_jobs: [expect.objectContaining({ scheduled_for: '2026-07-23T04:30:00.000Z' })],
    }))
  })
})
