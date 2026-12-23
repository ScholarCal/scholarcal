import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockCancelTasksForSource = vi.fn()
vi.mock('@/lib/tasks/lifecycle', () => ({
  cancelTasksForSource: (...args: unknown[]) => mockCancelTasksForSource(...args),
  ACTIVE_TASK_STATUSES: ['inbox', 'ready', 'scheduled', 'in_progress'],
}))

import {
  detectFeedProvider,
  deterministicSubscriptionEventId,
  isPlannableAssignment,
  parseIcsText,
  syncSubscription,
  backoffMinutes,
  fetchIcsFeed,
  normalizeFeedUrl,
  SUBSCRIPTION_SYNC_INTERVAL_MINUTES,
} from './icalSubscriptions'

const DAY_MS = 24 * 60 * 60 * 1000

function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

function buildIcs(events: Array<{ uid: string; summary: string; start: Date; end?: Date }>): string {
  const blocks = events.map((e) => {
    const lines = [
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `SUMMARY:${e.summary}`,
      `DTSTART:${icsDate(e.start)}`,
    ]
    if (e.end) lines.push(`DTEND:${icsDate(e.end)}`)
    lines.push('END:VEVENT')
    return lines.join('\r\n')
  })
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', ...blocks, 'END:VCALENDAR'].join('\r\n')
}

type Op = { table: string; op: string; payload?: any; options?: any; filters: any[] }

function createFakeDb(opts: { existingLinks?: any[]; activeTaskRows?: any[] } = {}) {
  const ops: Op[] = []
  let eventCounter = 0

  const from = (table: string) => {
    const filters: any[] = []
    const entry: Op = { table, op: 'select', filters }
    const builder: any = {
      select: vi.fn(() => builder),
      eq: vi.fn((col: string, val: any) => {
        filters.push(['eq', col, val])
        return builder
      }),
      neq: vi.fn(() => builder),
      in: vi.fn(() => builder),
      gte: vi.fn(() => builder),
      lt: vi.fn(() => builder),
      lte: vi.fn(() => builder),
      insert: vi.fn((payload: any) => {
        entry.op = 'insert'
        entry.payload = payload
        ops.push(entry)
        return builder
      }),
      update: vi.fn((payload: any) => {
        entry.op = 'update'
        entry.payload = payload
        ops.push(entry)
        return builder
      }),
      upsert: vi.fn((payload: any, options?: any) => {
        entry.op = 'upsert'
        entry.payload = payload
        entry.options = options
        ops.push(entry)
        return builder
      }),
      single: vi.fn(() =>
        Promise.resolve(
          (entry.op === 'insert' || entry.op === 'upsert') && table === 'user_events'
            ? { data: { id: entry.payload.id ?? `evt-${++eventCounter}` }, error: null }
            : { data: null, error: null },
        ),
      ),
      then: (resolve: any) => {
        if (entry.op === 'select' && table === 'calendar_subscription_events') {
          return Promise.resolve({ data: opts.existingLinks ?? [], error: null }).then(resolve)
        }
        if (entry.op === 'select' && table === 'tasks') {
          return Promise.resolve({ data: opts.activeTaskRows ?? [], error: null }).then(resolve)
        }
        return Promise.resolve({ data: [], error: null }).then(resolve)
      },
    }
    return builder
  }

  return { db: { from } as any, ops }
}

/**
 * A response shaped like the real one.
 *
 * The stub used to be `{ ok, text }`, which was enough while the fetch was
 * unconditional. It now reads `status` and `headers` so it can honour 304s and
 * cap oversized feeds, and a stub missing those fails in a way that says
 * nothing about the code under test.
 */
function stubFeed(ics: string, init: { status?: number; headers?: Record<string, string> } = {}) {
  const status = init.status ?? 200
  const headers = new Headers(init.headers ?? {})
  const response = {
    ok: status >= 200 && status < 300,
    status,
    headers,
    body: null,
    text: () => Promise.resolve(ics),
  }
  const fetchMock = vi.fn(() => Promise.resolve(response))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const SUBSCRIPTION = { id: 'sub-1', feed_url: 'https://school.instructure.com/feeds/calendars/user_abc.ics' }

function taskOps(ops: Op[]) {
  return ops.filter((o) => o.table === 'tasks')
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.unstubAllGlobals())

describe('detectFeedProvider', () => {
  it('TC-ICS-P1: recognises iCloud, Canvas, and TimeTree hosts', () => {
    expect(detectFeedProvider('https://p1-caldav.icloud.com/published/2/abc')).toBe('icloud')
    expect(detectFeedProvider('https://school.instructure.com/feeds/calendars/x.ics')).toBe('canvas')
    expect(detectFeedProvider('https://timetreeapp.com/ical/abc.ics')).toBe('timetree')
  })

  it('TC-ICS-P2: handles webcal:// feeds, which iCloud hands out by default', () => {
    expect(detectFeedProvider('webcal://p1-caldav.icloud.com/published/2/abc')).toBe('icloud')
  })

  it('TC-ICS-P3: matches on host, so a path mentioning a provider is not a match', () => {
    // The previous substring check called this one Canvas.
    expect(detectFeedProvider('https://example.com/instructure.com/feed.ics')).toBe('ical')
  })

  it('TC-ICS-P4: falls back to the generic hint for anything else', () => {
    expect(detectFeedProvider('https://example.com/calendar.ics')).toBe('ical')
    expect(detectFeedProvider('not-a-url')).toBe('ical')
  })
})

describe('isPlannableAssignment', () => {
  it('TC-ICS-01: accepts Canvas assignment UIDs regardless of title', () => {
    expect(
      isPlannableAssignment({
        uid: 'event-assignment-12345',
        title: 'Chapter 3 Reading',
        zero_duration: false,
      }),
    ).toBe(true)
  })

  it('TC-ICS-02: accepts study-keyword titles (regression)', () => {
    expect(
      isPlannableAssignment({ uid: 'event-999', title: 'Physics Midterm', zero_duration: false }),
    ).toBe(true)
  })

  it('TC-ICS-03: accepts zero-duration events (Canvas due-date markers)', () => {
    expect(
      isPlannableAssignment({ uid: 'event-777', title: 'Discussion Post 4', zero_duration: true }),
    ).toBe(true)
  })

  it('TC-ICS-04: rejects timed non-assignment events (lectures)', () => {
    expect(
      isPlannableAssignment({ uid: 'event-555', title: 'BIO 101 Lecture', zero_duration: false }),
    ).toBe(false)
  })
})

describe('parseIcsText zero-duration detection', () => {
  it('TC-ICS-05: flags events without DTEND as zero-duration and defaults end to +1h', () => {
    const start = new Date('2026-07-12T15:00:00Z')
    const events = parseIcsText(buildIcs([{ uid: 'event-assignment-1', summary: 'Reading', start }]))
    expect(events).toHaveLength(1)
    expect(events[0].zero_duration).toBe(true)
    expect(new Date(events[0].end_time).getTime() - new Date(events[0].start_time).getTime()).toBe(
      3600000,
    )
  })

  it('TC-ICS-06: events with a real DTEND are not zero-duration', () => {
    const start = new Date('2026-07-12T15:00:00Z')
    const end = new Date('2026-07-12T16:30:00Z')
    const events = parseIcsText(buildIcs([{ uid: 'event-1', summary: 'Lecture', start, end }]))
    expect(events[0].zero_duration).toBe(false)
  })
})

describe('parseIcsText all-day / date-only semantics', () => {
  // Regression: a VALUE=DATE assignment due Wednesday July 8 must stay on
  // July 8, not shift to Tuesday July 7 in timezones west of UTC. The fix
  // anchors date-only values at noon UTC and flags them all_day.
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:assignment-sta-hw',
    'SUMMARY:STA Homework',
    'DTSTART;VALUE=DATE:20260708',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')

  it('TC-ICS-06b: flags date-only DTSTART as all_day', () => {
    const events = parseIcsText(ics)
    expect(events).toHaveLength(1)
    expect(events[0].all_day).toBe(true)
  })

  it('TC-ICS-06c: anchors date-only start at noon UTC so the day is stable west of UTC', () => {
    const events = parseIcsText(ics)
    expect(events[0].start_time).toBe('2026-07-08T12:00:00.000Z')
    // In US Eastern (UTC-4/-5) noon UTC is still July 8, not July 7.
    const easternDay = new Date(events[0].start_time).toLocaleDateString('en-US', {
      timeZone: 'America/New_York',
      day: 'numeric',
    })
    expect(easternDay).toBe('8')
  })

  it('TC-ICS-06d: timed events remain not all_day', () => {
    const events = parseIcsText(
      buildIcs([{ uid: 'timed-1', summary: 'Lecture', start: new Date('2026-07-08T15:00:00Z') }]),
    )
    expect(events[0].all_day).toBe(false)
  })
})

describe('syncSubscription task creation', () => {
  it('TC-ICS-06e: derives a stable UUID per subscription event to close concurrent insert races', () => {
    const first = deterministicSubscriptionEventId('user-1', 'subscription-1', 'event-1')
    expect(first).toBe(deterministicSubscriptionEventId('user-1', 'subscription-1', 'event-1'))
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(first).not.toBe(deterministicSubscriptionEventId('user-1', 'subscription-1', 'event-2'))
  })

  it('TC-ICS-06f: upserts a deterministic user event and subscription link', async () => {
    const due = new Date(Date.now() + 2 * DAY_MS)
    stubFeed(buildIcs([{ uid: 'event-assignment-99', summary: 'CEN Assignment', start: due }]))
    const { db, ops } = createFakeDb()

    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    const userEvent = ops.find((o) => o.table === 'user_events' && o.op === 'upsert')
    expect(userEvent?.payload.id).toBe(
      deterministicSubscriptionEventId('user-1', SUBSCRIPTION.id, 'event-assignment-99'),
    )
    expect(userEvent?.options).toMatchObject({ onConflict: 'id' })
    expect(ops.find((o) => o.table === 'calendar_subscription_events' && o.op === 'upsert')?.options)
      .toMatchObject({ onConflict: 'subscription_id,event_uid' })
  })

  it('TC-ICS-07: creates a task for an assignment-UID event without study keywords', async () => {
    const due = new Date(Date.now() + 2 * DAY_MS)
    stubFeed(buildIcs([{ uid: 'event-assignment-12345', summary: 'Chapter 3 Reading', start: due }]))
    const { db, ops } = createFakeDb()

    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    const tasks = taskOps(ops)
    expect(tasks).toHaveLength(1)
    expect(tasks[0].op).toBe('upsert')
    expect(tasks[0].payload).toMatchObject({ title: 'Chapter 3 Reading', status: 'ready' })
  })

  it('TC-ICS-08: still creates tasks for keyword titles (regression)', async () => {
    const due = new Date(Date.now() + 2 * DAY_MS)
    stubFeed(
      buildIcs([
        {
          uid: 'event-1',
          summary: 'Physics Midterm',
          start: due,
          end: new Date(due.getTime() + 3600000),
        },
      ]),
    )
    const { db, ops } = createFakeDb()

    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    expect(taskOps(ops)).toHaveLength(1)
    expect(taskOps(ops)[0].payload).toMatchObject({ priority: 'high' })
  })

  it('TC-ICS-09: does not create tasks for timed lecture-style events', async () => {
    const start = new Date(Date.now() + 2 * DAY_MS)
    stubFeed(
      buildIcs([
        {
          uid: 'event-555',
          summary: 'BIO 101 Lecture',
          start,
          end: new Date(start.getTime() + 90 * 60000),
        },
      ]),
    )
    const { db, ops } = createFakeDb()

    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    expect(taskOps(ops)).toHaveLength(0)
  })

  it('TC-ICS-10: does not create tasks for assignments older than the grace window', async () => {
    const old = new Date(Date.now() - 30 * DAY_MS)
    stubFeed(buildIcs([{ uid: 'event-assignment-1', summary: 'Ancient homework', start: old }]))
    const { db, ops } = createFakeDb()

    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    expect(taskOps(ops)).toHaveLength(0)
  })

  it('TC-ICS-11: re-syncing an unchanged feed creates no new events or tasks', async () => {
    const due = new Date(Date.now() + 2 * DAY_MS)
    const ics = buildIcs([
      { uid: 'event-assignment-12345', summary: 'Chapter 3 Reading', start: due },
    ])
    stubFeed(ics)

    // First sync to learn the event hash the code computes
    const first = createFakeDb()
    await syncSubscription(first.db, 'user-1', SUBSCRIPTION)
    const linkInsert = first.ops.find(
      (o) => o.table === 'calendar_subscription_events' && o.op === 'upsert',
    )
    expect(linkInsert).toBeDefined()

    // Second sync: feed unchanged, link row already exists with same hash
    const second = createFakeDb({
      existingLinks: [
        {
          id: 'link-1',
          event_uid: 'event-assignment-12345',
          event_hash: linkInsert!.payload.event_hash,
          user_event_id: 'evt-1',
        },
      ],
    })
    const result = await syncSubscription(second.db, 'user-1', SUBSCRIPTION)

    expect(result.imported).toBe(0)
    expect(second.ops.filter((o) => o.table === 'user_events' && o.op === 'upsert')).toHaveLength(0)
    expect(taskOps(second.ops)).toHaveLength(0)
  })

  it('TC-ICS-12: a moved due date updates the linked task', async () => {
    const due = new Date(Date.now() + 2 * DAY_MS)
    stubFeed(buildIcs([{ uid: 'event-assignment-12345', summary: 'Chapter 3 Reading', start: due }]))
    const { db, ops } = createFakeDb({
      existingLinks: [
        {
          id: 'link-1',
          event_uid: 'event-assignment-12345',
          event_hash: 'stale-hash-from-before-the-date-moved',
          user_event_id: 'evt-1',
        },
      ],
    })

    const result = await syncSubscription(db, 'user-1', SUBSCRIPTION)

    expect(result.updated).toBe(1)
    const taskUpdates = taskOps(ops).filter((o) => o.op === 'update')
    expect(taskUpdates).toHaveLength(1)
    expect(taskUpdates[0].payload).toMatchObject({ title: 'Chapter 3 Reading' })
    expect(taskUpdates[0].filters).toContainEqual(['eq', 'source_ref', 'evt-1'])
  })
})

describe('syncSubscription task lifecycle', () => {
  it('TC-ICS-13: an assignment that left the feed cancels its linked task', async () => {
    // Feed is now empty; one previously-synced link exists
    stubFeed(buildIcs([]))
    const { db } = createFakeDb({
      existingLinks: [
        {
          id: 'link-1',
          event_uid: 'event-assignment-12345',
          event_hash: 'whatever',
          user_event_id: 'evt-old',
        },
      ],
    })

    const result = await syncSubscription(db, 'user-1', SUBSCRIPTION)

    expect(result.stale).toBe(1)
    expect(mockCancelTasksForSource).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: 'user-1',
        sourceType: 'calendar_event',
        sourceRefs: ['evt-old'],
      }),
    )
  })

  it('TC-ICS-14: no stale rows → no cancellation call', async () => {
    const due = new Date(Date.now() + 2 * DAY_MS)
    stubFeed(buildIcs([{ uid: 'event-assignment-1', summary: 'Chapter 3 Reading', start: due }]))
    const { db } = createFakeDb()

    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    expect(mockCancelTasksForSource).not.toHaveBeenCalled()
  })

  it('TC-ICS-15: skips task creation when an active duplicate exists for the same day', async () => {
    const due = new Date(Date.now() + 2 * DAY_MS)
    stubFeed(
      buildIcs([{ uid: 'event-assignment-77', summary: 'Section 3.3 Homework [STA2023]', start: due }]),
    )
    const { db, ops } = createFakeDb({
      activeTaskRows: [
        {
          id: 'existing-task',
          title: 'Section 3.3 Homework [STA2023]',
          due_at: due.toISOString(),
          status: 'ready',
        },
      ],
    })

    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    // event row still imported, but no duplicate task upsert
    expect(taskOps(ops).filter((o) => o.op === 'upsert')).toHaveLength(0)
  })
})

describe('fetching a feed on a schedule', () => {
  const FEED = 'https://school.instructure.com/feeds/calendars/user_abc.ics'

  it('TC-ICS-20: sends validators and reports an unchanged feed without parsing', async () => {
    // A Canvas calendar changes a few times a week and is polled every half
    // hour. The other ~330 fetches should cost a round trip, not a parse.
    const fetchMock = stubFeed('', { status: 304 })
    const result = await fetchIcsFeed(FEED, { etag: 'W/"abc"', lastModified: 'Mon, 01 Sep 2026 00:00:00 GMT' })

    expect(result).toEqual({ changed: false })
    const headers = (fetchMock.mock.calls[0][1] as any).headers
    expect(headers['If-None-Match']).toBe('W/"abc"')
    expect(headers['If-Modified-Since']).toBe('Mon, 01 Sep 2026 00:00:00 GMT')
  })

  it('TC-ICS-21: omits validators when none are stored', async () => {
    const fetchMock = stubFeed(buildIcs([{ uid: 'u1', summary: 'X', start: new Date() }]))
    await fetchIcsFeed(FEED)
    const headers = (fetchMock.mock.calls[0][1] as any).headers
    expect(headers['If-None-Match']).toBeUndefined()
    expect(headers['If-Modified-Since']).toBeUndefined()
  })

  it('TC-ICS-22: returns the validators so the next run can send them back', async () => {
    stubFeed(buildIcs([{ uid: 'u1', summary: 'X', start: new Date() }]), {
      headers: { etag: 'W/"v2"', 'last-modified': 'Tue, 02 Sep 2026 00:00:00 GMT' },
    })
    const result = await fetchIcsFeed(FEED)
    expect(result).toMatchObject({ changed: true, etag: 'W/"v2"' })
  })

  it('TC-ICS-23: refuses a feed too large to be a calendar', async () => {
    stubFeed('BEGIN:VCALENDAR', { headers: { 'content-length': String(50 * 1024 * 1024) } })
    await expect(fetchIcsFeed(FEED)).rejects.toThrow('ICAL_FEED_TOO_LARGE')
  })

  it('TC-ICS-24: refuses a feed pointed at internal infrastructure', async () => {
    // feed_url is user-supplied and only validated as a URL, so without this a
    // scheduled server-side fetch is an SSRF primitive.
    for (const url of ['http://localhost/x.ics', 'https://127.0.0.1/x.ics', 'https://169.254.169.254/x.ics']) {
      await expect(fetchIcsFeed(url)).rejects.toThrow('ICAL_URL_NOT_ALLOWED')
    }
  })
})

describe('backoff', () => {
  it('TC-ICS-25: polls a healthy feed on the interval and a broken one less often', () => {
    expect(backoffMinutes(0)).toBe(SUBSCRIPTION_SYNC_INTERVAL_MINUTES)
    expect(backoffMinutes(1)).toBe(60)
    expect(backoffMinutes(2)).toBe(120)
    // Capped, so a feed that recovers is retried within the day rather than
    // backing off toward never.
    expect(backoffMinutes(20)).toBe(6 * 60)
  })
})

describe('a feed the user switched off', () => {
  it('TC-ICS-26: is not re-enabled by a successful sync', async () => {
    // Harmless while syncing was manual; on a 30-minute schedule it means a
    // feed you disabled turns itself back on within the hour.
    const { db, ops } = createFakeDb()
    stubFeed(buildIcs([{ uid: 'u1', summary: 'Lecture', start: new Date(Date.now() + DAY_MS) }]))
    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    const settled = ops.filter((o) => o.table === 'calendar_subscriptions' && o.op === 'update')
    expect(settled.length).toBeGreaterThan(0)
    for (const op of settled) {
      expect(op.payload).not.toHaveProperty('enabled')
    }
  })
})

describe('an event that comes back', () => {
  it('TC-ICS-27: is un-canceled when it reappears in the feed', async () => {
    // The link row survives, so an unchanged hash skips the update branch and
    // the event stayed canceled forever.
    const start = new Date(Date.now() + DAY_MS)
    const ics = buildIcs([{ uid: 'u1', summary: 'Lecture', start }])
    const events = parseIcsText(ics)
    const { db, ops } = createFakeDb({
      existingLinks: [{
        id: 'link-1',
        event_uid: 'u1',
        event_hash: events[0].hash,
        user_event_id: 'evt-1',
        is_stale: true,
      }],
    })
    stubFeed(ics)
    await syncSubscription(db, 'user-1', SUBSCRIPTION)

    const revived = ops.find((o) =>
      o.table === 'user_events' && o.op === 'update' && o.payload?.status === 'scheduled')
    expect(revived).toBeTruthy()
    expect(revived?.filters).toContainEqual(['eq', 'id', 'evt-1'])
  })
})

describe('a feed that has not changed', () => {
  it('TC-ICS-28: does no work when the body is byte-identical', async () => {
    // Canvas answers 200 to a conditional request regardless, so without this
    // the 30-minute schedule re-parses and re-upserts several hundred events
    // forty-eight times a day to discover nothing happened.
    const ics = buildIcs([{ uid: 'u1', summary: 'Lecture', start: new Date(Date.now() + DAY_MS) }])
    const first = createFakeDb()
    stubFeed(ics)
    await syncSubscription(first.db, 'user-1', SUBSCRIPTION, { useValidators: true })

    const stored = first.ops.find((o) =>
      o.table === 'calendar_subscriptions' && o.op === 'update' && o.payload?.content_hash)
    expect(stored?.payload.content_hash).toBeTruthy()

    const second = createFakeDb()
    stubFeed(ics)
    const result = await syncSubscription(
      second.db,
      'user-1',
      { ...SUBSCRIPTION, content_hash: stored!.payload.content_hash },
      { useValidators: true },
    )

    expect(result).toMatchObject({ unchanged: true, imported: 0, updated: 0, stale: 0 })
    expect(second.ops.some((o) => o.table === 'user_events')).toBe(false)
  })

  it('TC-ICS-29: still does the work when a person presses sync', async () => {
    // Someone pressing "sync now" usually thinks something is missing;
    // answering that with "nothing changed" would be the wrong response.
    const ics = buildIcs([{ uid: 'u1', summary: 'Lecture', start: new Date(Date.now() + DAY_MS) }])
    const { db, ops } = createFakeDb()
    stubFeed(ics)
    const result = await syncSubscription(db, 'user-1', { ...SUBSCRIPTION, content_hash: 'whatever' })

    expect(result.unchanged).toBeUndefined()
    expect(ops.some((o) => o.table === 'user_events')).toBe(true)
  })

  it('TC-ICS-30: does not re-cancel events it already knows are gone', async () => {
    const start = new Date(Date.now() + DAY_MS)
    const { db, ops } = createFakeDb({
      existingLinks: [
        { id: 'link-old', event_uid: 'gone-long-ago', event_hash: 'h', user_event_id: 'evt-old', is_stale: true },
        { id: 'link-new', event_uid: 'just-vanished', event_hash: 'h', user_event_id: 'evt-new', is_stale: false },
      ],
    })
    stubFeed(buildIcs([{ uid: 'u1', summary: 'Lecture', start }]))
    const result = await syncSubscription(db, 'user-1', SUBSCRIPTION)

    // Only the one that vanished this run.
    expect(result.stale).toBe(1)
    const canceled = ops.filter((o) =>
      o.table === 'user_events' && o.op === 'update' && o.payload?.status === 'canceled')
    expect(canceled).toHaveLength(1)
    expect(canceled[0].filters).toContainEqual(['eq', 'id', 'evt-new'])
  })
})

describe('Apple Calendar feeds (ICS-001, ICS-002)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('TC-ICS-W1: a webcal:// link passes the URL guard and is fetched over https', async () => {
    expect(normalizeFeedUrl('  webcal://p185-caldav.icloud.com/published/2/abc ')).toBe('https://p185-caldav.icloud.com/published/2/abc')
    const fetchMock = vi.fn(async () => new Response('BEGIN:VCALENDAR\r\nEND:VCALENDAR', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchIcsFeed('webcal://p185-caldav.icloud.com/published/2/abc')).resolves.toMatchObject({ changed: true })
    expect(fetchMock.mock.calls[0][0]).toBe('https://p185-caldav.icloud.com/published/2/abc')
  })

  it('TC-ICS-W2: the SSRF guard still rejects private hosts behind webcal://', async () => {
    await expect(fetchIcsFeed('webcal://127.0.0.1/x.ics')).rejects.toThrow('ICAL_URL_NOT_ALLOWED')
  })

  it('TC-ICS-TZ1: DTSTART;TZID=America/New_York keeps the local wall time (2 PM stays 2 PM Eastern)', () => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0',
      'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Walk Cookie',
      'DTSTART;TZID=America/New_York:20261224T140000',
      'DTEND;TZID=America/New_York:20261224T150000',
      'END:VEVENT',
      'BEGIN:VEVENT', 'UID:b', 'SUMMARY:Summer',
      'DTSTART;TZID="America/New_York":20260715T180000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const [winter, summer] = parseIcsText(ics)
    expect(winter.start_time).toBe('2026-12-24T19:00:00.000Z')
    expect(winter.end_time).toBe('2026-12-24T20:00:00.000Z')
    expect(summer.start_time).toBe('2026-07-15T22:00:00.000Z')
  })

  it('TC-ICS-TZ2: floating times use X-WR-TIMEZONE; UTC and unknown zones are unchanged', () => {
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-TIMEZONE:America/Chicago',
      'BEGIN:VEVENT', 'UID:f', 'SUMMARY:Floating', 'DTSTART:20261225T180000', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:z', 'SUMMARY:Utc', 'DTSTART;TZID=America/New_York:20261225T180000Z', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:u', 'SUMMARY:Unknown', 'DTSTART;TZID=Not/AZone:20261225T180000', 'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')
    const [floating, utc, unknown] = parseIcsText(ics)
    expect(floating.start_time).toBe('2026-12-26T00:00:00.000Z')
    expect(utc.start_time).toBe('2026-12-25T18:00:00.000Z')
    expect(unknown.start_time).toBe('2026-12-25T18:00:00.000Z')
  })
})
