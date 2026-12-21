import { describe, expect, it } from 'vitest'
import {
  AvailabilityProfile,
  LiveProviderSource,
  LocalEventsSource,
  buildAvailabilityProfile,
  toProfileBusyWindows,
  type AvailabilitySource,
} from './availabilityProfile'
import { DEFAULT_SCHEDULING_PREFERENCES } from '@/lib/scheduling/schedulingPreferences'

const WINDOW = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-05T00:00:00.000Z' }

function profile(
  busy: Array<{ start: string; end: string; allDay?: boolean }>,
  overrides: Partial<ConstructorParameters<typeof AvailabilityProfile>[0]> = {},
) {
  return new AvailabilityProfile({
    timezone: 'UTC',
    window: WINDOW,
    busy,
    generatedAt: '2026-08-03T00:00:00.000Z',
    ...overrides,
  })
}

describe('toProfileBusyWindows (privacy boundary)', () => {
  it('TC-AP-01: keeps only times and the all-day flag, dropping every detail', () => {
    const windows = toProfileBusyWindows([
      {
        start_time: '2026-08-03T14:00:00Z',
        end_time: '2026-08-03T15:00:00Z',
        all_day: false,
        // Fields a real row carries; none may survive.
        title: 'Therapy with Dr. Reyes',
        location: 'Clinic',
        description: 'bring notes',
      } as never,
    ])

    expect(windows).toEqual([
      { start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' },
    ])
    const dump = JSON.stringify(windows)
    expect(dump).not.toContain('Therapy')
    expect(dump).not.toContain('Reyes')
    expect(dump).not.toContain('Clinic')
    expect(dump).not.toContain('notes')
  })

  it('TC-AP-02: marks all-day rows and skips malformed times', () => {
    expect(toProfileBusyWindows([
      { start_time: '2026-08-03T00:00:00Z', end_time: '2026-08-04T00:00:00Z', all_day: true },
      { start_time: null, end_time: '2026-08-03T15:00:00Z' },
      { start_time: 'not-a-date', end_time: 'not-a-date' },
    ])).toEqual([
      { start: '2026-08-03T00:00:00.000Z', end: '2026-08-04T00:00:00.000Z', allDay: true },
    ])
  })
})

describe('AvailabilityProfile constraints', () => {
  it('TC-AP-03: detects overlap, including against an all-day entry', () => {
    const subject = profile([
      { start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' },
      { start: '2026-08-04T00:00:00.000Z', end: '2026-08-05T00:00:00.000Z', allDay: true },
    ])

    expect(subject.hasConflict({ start: '2026-08-03T14:30:00.000Z', end: '2026-08-03T15:30:00.000Z' })).toBe(true)
    expect(subject.hasConflict({ start: '2026-08-03T16:00:00.000Z', end: '2026-08-03T17:00:00.000Z' })).toBe(false)
    expect(subject.hasConflict({ start: '2026-08-04T12:00:00.000Z', end: '2026-08-04T13:00:00.000Z' })).toBe(true)
  })

  it('TC-AP-04: an all-day entry does not consume the day\'s schedulable load', () => {
    const subject = profile([
      { start: '2026-08-04T00:00:00.000Z', end: '2026-08-05T00:00:00.000Z', allDay: true },
      { start: '2026-08-04T14:00:00.000Z', end: '2026-08-04T15:00:00.000Z' },
    ])

    // 60 minutes, not 1500.
    expect(subject.busyMinutesOn('2026-08-04')).toBe(60)
  })

  it('TC-AP-05: bounds slots to the schedulable day', () => {
    const subject = profile([])

    expect(subject.isWithinWorkingHours({ start: '2026-08-03T10:00:00.000Z', end: '2026-08-03T11:00:00.000Z' })).toBe(true)
    // Ends exactly at the 21:00 close.
    expect(subject.isWithinWorkingHours({ start: '2026-08-03T20:00:00.000Z', end: '2026-08-03T21:00:00.000Z' })).toBe(true)
    // Starts before the 09:00 open.
    expect(subject.isWithinWorkingHours({ start: '2026-08-03T07:00:00.000Z', end: '2026-08-03T08:00:00.000Z' })).toBe(false)
    // Runs 30 minutes past the close.
    expect(subject.isWithinWorkingHours({ start: '2026-08-03T20:00:00.000Z', end: '2026-08-03T21:30:00.000Z' })).toBe(false)
  })

  it('TC-AP-06: flags a back-to-back slot as a buffer violation, not a conflict', () => {
    const subject = profile([
      { start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' },
    ])
    const backToBack = { start: '2026-08-03T15:00:00.000Z', end: '2026-08-03T16:00:00.000Z' }

    expect(subject.hasConflict(backToBack)).toBe(false)
    expect(subject.violatesBuffer(backToBack)).toBe(true)
    // 15 minutes clear on the default preference.
    expect(subject.violatesBuffer({ start: '2026-08-03T15:15:00.000Z', end: '2026-08-03T16:15:00.000Z' })).toBe(false)
  })

  it('TC-AP-07: applies the daily cap against already-committed time', () => {
    const subject = profile([
      { start: '2026-08-03T09:00:00.000Z', end: '2026-08-03T16:00:00.000Z' },
    ])

    // 7h committed + 2h proposed exceeds the 8h default cap.
    expect(subject.exceedsDailyCap({ start: '2026-08-03T17:00:00.000Z', end: '2026-08-03T19:00:00.000Z' })).toBe(true)
    // A different day is unaffected.
    expect(subject.exceedsDailyCap({ start: '2026-08-04T17:00:00.000Z', end: '2026-08-04T19:00:00.000Z' })).toBe(false)
  })

  it('TC-AP-08: free windows are buffer-padded, so a back-to-back window is not offered', () => {
    const subject = profile([
      { start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' },
    ])
    const after = subject.freeWindows().find((window) => window.start > '2026-08-03T14:00:00.000Z')

    expect(after).toBeDefined()
    // Starts at 15:15, not 15:00 — the 15-minute buffer is structural.
    expect(after!.start).toBe('2026-08-03T15:15:00.000Z')
  })
})

describe('AvailabilityProfile.toModelContext (prompt boundary)', () => {
  it('TC-AP-09: carries only times, durations, and counts', () => {
    const subject = profile([
      { start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' },
    ])
    const context = subject.toModelContext()

    expect(context.timezone).toBe('UTC')
    expect(context.bufferMinutes).toBe(DEFAULT_SCHEDULING_PREFERENCES.bufferMinutes)
    expect(context.busyMinutesByDay).toEqual([{ day: '2026-08-03', busyMinutes: 60 }])
    expect(context.liveVerified).toBe(false)

    // Every leaf value is a string time, a number, or a boolean — never an
    // object that could smuggle event fields.
    for (const entry of context.freeWindows) {
      expect(Object.keys(entry).sort()).toEqual(['display', 'end', 'minutes', 'start'])
    }
  })
})

// ── Sources ─────────────────────────────────────────────────────────────

type FakeCall = { table: string; filters: Record<string, unknown> }

function fakeDb(
  responses: Record<string, { data?: unknown[]; error?: { message: string } }>,
  calls: FakeCall[] = [],
) {
  return {
    calls,
    from(table: string) {
      const record: FakeCall = { table, filters: {} }
      calls.push(record)
      const builder: any = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          record.filters[`eq:${column}`] = value
          return builder
        },
        in: (column: string, value: unknown) => {
          record.filters[`in:${column}`] = value
          return builder
        },
        lt: (column: string, value: unknown) => {
          record.filters[`lt:${column}`] = value
          return builder
        },
        gt: (column: string, value: unknown) => {
          record.filters[`gt:${column}`] = value
          return builder
        },
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(responses[table] ?? { data: [] }).then(resolve),
      }
      return builder
    },
  }
}

describe('LocalEventsSource', () => {
  it('TC-AP-10: reads external calendars too, so an imported event blocks time', async () => {
    const calls: FakeCall[] = []
    const db = fakeDb({
      user_events: { data: [{ start_time: '2026-08-03T14:00:00Z', end_time: '2026-08-03T15:00:00Z' }] },
      external_events: { data: [{ start_time: '2026-08-03T17:00:00Z', end_time: '2026-08-03T18:00:00Z' }] },
    }, calls)

    const loaded = await new LocalEventsSource(db, 'user-1').load(WINDOW)

    expect(loaded.busy).toHaveLength(2)
    expect(calls.map((call) => call.table).sort()).toEqual(['external_events', 'user_events'])
  })

  it('TC-AP-11: filters to schedulable statuses so a cancelled event is not busy', async () => {
    const calls: FakeCall[] = []
    const db = fakeDb({ user_events: { data: [] }, external_events: { data: [] } }, calls)

    await new LocalEventsSource(db, 'user-1').load(WINDOW)

    const userEvents = calls.find((call) => call.table === 'user_events')!
    expect(userEvents.filters['in:status']).toEqual(['confirmed', 'scheduled', 'tentative', 'locked'])
  })

  it('TC-AP-12: uses true interval overlap, catching an event straddling the window', async () => {
    const calls: FakeCall[] = []
    const db = fakeDb({ user_events: { data: [] }, external_events: { data: [] } }, calls)

    await new LocalEventsSource(db, 'user-1').load(WINDOW)

    const userEvents = calls.find((call) => call.table === 'user_events')!
    expect(userEvents.filters['lt:start_time']).toBe(WINDOW.end)
    expect(userEvents.filters['gt:end_time']).toBe(WINDOW.start)
  })

  it('TC-AP-13: an unavailable external mirror degrades instead of failing the projection', async () => {
    const db = fakeDb({
      user_events: { data: [{ start_time: '2026-08-03T14:00:00Z', end_time: '2026-08-03T15:00:00Z' }] },
      external_events: { error: { message: 'relation does not exist' } },
    })

    const loaded = await new LocalEventsSource(db, 'user-1').load(WINDOW)
    expect(loaded.busy).toHaveLength(1)
  })

  it('TC-AP-14: a failing own-events read is fatal, never silently empty', async () => {
    const db = fakeDb({
      user_events: { error: { message: 'permission denied' } },
      external_events: { data: [] },
    })

    await expect(new LocalEventsSource(db, 'user-1').load(WINDOW)).rejects.toThrow('permission denied')
  })
})

describe('LiveProviderSource', () => {
  const local: AvailabilitySource = {
    kind: 'local',
    load: async () => ({
      busy: [{ start: '2026-08-03T14:00:00.000Z', end: '2026-08-03T15:00:00.000Z' }],
      liveVerified: false,
      providers: [],
    }),
  }

  it('TC-AP-15: merges provider conflicts onto the local set rather than replacing it', async () => {
    const source = new LiveProviderSource(local, async () => ({
      verified: true,
      providers: [{ provider: 'google', state: 'verified' as const, checked_at: '2026-08-03T00:00:00Z' }],
      conflicts: [{ start: '2026-08-03T17:00:00Z', end: '2026-08-03T18:00:00Z' }],
    }))

    const loaded = await source.load(WINDOW)

    expect(loaded.busy).toHaveLength(2)
    expect(loaded.liveVerified).toBe(true)
    expect(loaded.providers).toEqual([
      { provider: 'google', state: 'verified', checkedAt: '2026-08-03T00:00:00Z' },
    ])
  })

  it('TC-AP-16: a failed live check clears verification but keeps the local busy set', async () => {
    const source = new LiveProviderSource(local, async () => {
      throw new Error('Google FreeBusy unavailable')
    })

    const loaded = await source.load(WINDOW)

    expect(loaded.liveVerified).toBe(false)
    expect(loaded.busy).toHaveLength(1)
  })

  it('TC-AP-17: an unverified provider read never reports the window as verified', async () => {
    const source = new LiveProviderSource(local, async () => ({
      verified: false,
      providers: [{ provider: 'microsoft', state: 'failed' as const, checked_at: '2026-08-03T00:00:00Z' }],
      conflicts: [],
    }))

    const profileFromSource = await buildAvailabilityProfile({
      source,
      window: WINDOW,
      timezone: 'UTC',
    })

    expect(profileFromSource.liveVerified).toBe(false)
    expect(profileFromSource.toModelContext().liveVerified).toBe(false)
  })
})
