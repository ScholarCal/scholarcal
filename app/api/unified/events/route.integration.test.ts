import { beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { GET } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/sharedCalendars/access', () => ({
  listAccessibleSharedCalendars: vi.fn(),
}))
vi.mock('@/lib/publicCalendars/holidays', () => ({
  fetchPublicHolidayEvents: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { listAccessibleSharedCalendars } from '@/lib/sharedCalendars/access'
import { fetchPublicHolidayEvents } from '@/lib/publicCalendars/holidays'

const mockedCreateClient = vi.mocked(createClient)
const mockedListAccessibleSharedCalendars = vi.mocked(listAccessibleSharedCalendars)
const mockedFetchPublicHolidayEvents = vi.mocked(fetchPublicHolidayEvents)

type LocalRow = {
  id: string
  user_id?: string
  title: string
  description: string | null
  start_time: string
  end_time: string
  status: string
  color?: string | null
  shared_calendar_id?: string | null
  conference_link?: string | null
  conference_type?: 'meet' | 'teams' | 'zoom' | 'none' | null
  conference_id?: string | null
  source?: string | null
  kind?: string | null
  task_id?: string | null
  location?: string | null
  all_day?: boolean | null
  recurrence_rule?: string | null
}

type ExternalRow = {
  id: string
  provider: string
  title: string
  description: string | null
  location: string | null
  start_time: string
  end_time: string
  all_day: boolean
  status: string | null
  source_type: string | null
  external_event_id: string
  external_calendar_id: string
  source_metadata: unknown
}

type CalendarRow = {
  external_id: string
  context_code: string | null
  name: string
}

const DEFAULT_START = '2026-03-01T00:00:00Z'
const DEFAULT_END = '2026-03-31T23:59:59Z'

function makeRequest(params: Record<string, string | string[]> = {}): Request {
  const url = new URL('http://localhost/api/unified/events')
  const merged: Record<string, string | string[]> = { start: DEFAULT_START, end: DEFAULT_END, source: 'all', ...params }
  for (const [k, v] of Object.entries(merged)) {
    if (Array.isArray(v)) {
      for (const item of v) url.searchParams.append(k, item)
    } else {
      url.searchParams.set(k, v)
    }
  }
  return new Request(url.toString())
}

function sampleLocal(overrides: Partial<LocalRow> = {}): LocalRow {
  return {
    id: 'local-1',
    title: 'Local Event',
    description: null,
    start_time: '2026-03-10T14:00:00Z',
    end_time: '2026-03-10T15:00:00Z',
    status: 'confirmed',
    conference_link: null,
    ...overrides,
  }
}

function sampleExternal(provider: 'canvas' | 'google', overrides: Partial<ExternalRow> = {}): ExternalRow {
  return {
    id: `${provider}-ext-1`,
    provider,
    title: `${provider} Event`,
    description: null,
    location: null,
    start_time: '2026-03-15T10:00:00Z',
    end_time: '2026-03-15T11:00:00Z',
    all_day: false,
    status: 'active',
    source_type: 'event',
    external_event_id: `${provider}-event-001`,
    external_calendar_id: `${provider}-cal-001`,
    source_metadata: null,
    ...overrides,
  }
}

function createSupabaseMock(options: {
  userId?: string | null
  localRows?: LocalRow[]
  /** Stored first occurrences of repeating events, wherever they start. */
  seriesRoots?: LocalRow[]
  canvasRows?: ExternalRow[]
  googleRows?: ExternalRow[]
  microsoftRows?: ExternalRow[]
  calendarRows?: CalendarRow[]
  eventLinks?: Array<{ user_event_id: string; external_event_id: string; link_type: string }>
  localError?: string | null
  canvasError?: string | null
  googleError?: string | null
}) {
  const {
    userId = 'user-1',
    localRows = [],
    seriesRoots = [],
    canvasRows = [],
    googleRows = [],
    microsoftRows = [],
    calendarRows = [],
    eventLinks = [],
    localError = null,
    canvasError = null,
    googleError = null,
  } = options

  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: userId ? { id: userId } : null },
      error: null,
    })),
  }

  const from = vi.fn((table: string) => {
    if (table === 'user_events') {
      // The series lookup is the only user_events read that filters with `.not`.
      let seriesLookup = false
      const b: any = {
        select: vi.fn(() => b),
        eq: vi.fn(() => b),
        gte: vi.fn(() => b),
        lte: vi.fn(() => b),
        neq: vi.fn(() => b),
        not: vi.fn(() => { seriesLookup = true; return b }),
        then: (resolve: any) => Promise.resolve(seriesLookup
          ? { data: seriesRoots, error: null }
          : { data: localError ? null : localRows, error: localError ? { message: localError } : null }).then(resolve),
      }
      return b
    }

    if (table === 'external_events') {
      let provider: string | null = null
      let sourceType: string | null = null
      let calendarIdFilter: string[] | null = null
      const b: any = {
        select: vi.fn(() => b),
        eq: vi.fn((k: string, v: unknown) => {
          if (k === 'provider') provider = String(v)
          if (k === 'source_type') sourceType = String(v)
          return b
        }),
        in: vi.fn((k: string, v: unknown) => {
          if (k === 'external_calendar_id' && Array.isArray(v)) calendarIdFilter = v.map(String)
          return b
        }),
        gte: vi.fn(() => b),
        lte: vi.fn(() => b),
        then: (resolve: any) => {
          const base = provider === 'google' ? googleRows : provider === 'microsoft' ? microsoftRows : canvasRows
          const maybeErrored = provider === 'google'
            ? { data: googleError ? null : base, error: googleError ? { message: googleError } : null }
            : { data: canvasError ? null : base, error: canvasError ? { message: canvasError } : null }

          let filtered = (maybeErrored.data ?? []) as ExternalRow[]
          if (sourceType) filtered = filtered.filter(row => row.source_type === sourceType)
          if (calendarIdFilter && calendarIdFilter.length > 0) {
            filtered = filtered.filter(row => calendarIdFilter!.includes(row.external_calendar_id))
          }
          return Promise.resolve({ ...maybeErrored, data: filtered }).then(resolve)
        },
      }
      return b
    }

    if (table === 'external_calendars') {
      let ids: string[] = []
      const b: any = {
        select: vi.fn(() => b),
        eq: vi.fn(() => b),
        in: vi.fn((k: string, v: unknown) => {
          if (k === 'external_id' && Array.isArray(v)) ids = v.map(String)
          return b
        }),
        then: (resolve: any) => Promise.resolve({ data: calendarRows.filter(c => ids.includes(c.external_id)), error: null }).then(resolve),
      }
      return b
    }

    if (table === 'event_links') {
      let userIds: string[] = []
      let extIds: string[] = []
      const b: any = {
        select: vi.fn(() => b),
        in: vi.fn((k: string, v: unknown) => {
          if (k === 'user_event_id' && Array.isArray(v)) userIds = v.map(String)
          if (k === 'external_event_id' && Array.isArray(v)) extIds = v.map(String)
          return b
        }),
        then: (resolve: any) => Promise.resolve({
          data: eventLinks.filter((l) => userIds.includes(l.user_event_id) && extIds.includes(l.external_event_id)),
          error: null,
        }).then(resolve),
      }
      return b
    }

    // Any other table (e.g. shared_calendar_events links) resolves empty.
    const b: any = { select: vi.fn(() => b), eq: vi.fn(() => b), in: vi.fn(() => b), then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve) }
    return b
  })

  return { supabase: { auth, from } }
}

describe('GET /api/unified/events', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedListAccessibleSharedCalendars.mockResolvedValue([])
    mockedFetchPublicHolidayEvents.mockResolvedValue({
      events: [],
      cached: false,
      fetchedAt: '2026-03-01T00:00:00.000Z',
    })
  })

  it('TC-UE-01: returns 401 when not authenticated', async () => {
    const { supabase } = createSupabaseMock({ userId: null })
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest())
    expect(res.status).toBe(401)
  })

  it('EVT-016: a yearly event with no end shows in a later year with a per-date id', async () => {
    const root = sampleLocal({
      id: 'moms-birthday',
      title: "Mom's birthday",
      start_time: '2025-03-10T00:00:00.000Z',
      end_time: '2025-03-11T00:00:00.000Z',
      all_day: true,
      recurrence_rule: 'FREQ=YEARLY',
    })
    const threeYears = sampleLocal({ id: 'bounded', start_time: '2025-03-12T00:00:00.000Z', end_time: '2025-03-13T00:00:00.000Z', recurrence_rule: 'FREQ=YEARLY;COUNT=3' })
    const { supabase } = createSupabaseMock({ localRows: [], seriesRoots: [root, threeYears] })
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'all' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    const local = body.events.filter((event: any) => event.provider === 'local')
    expect(local).toHaveLength(1)
    expect(local[0]).toMatchObject({
      id: 'moms-birthday:2026-03-10',
      title: "Mom's birthday",
      start_time: '2026-03-10T00:00:00.000Z',
      end_time: '2026-03-11T00:00:00.000Z',
      all_day: true,
    })
  })

  it('TC-UE-02: source=google returns Google events from external_events', async () => {
    const { supabase } = createSupabaseMock({ googleRows: [sampleExternal('google')] })
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'google' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].provider).toBe('google')
  })

  it('TC-UE-02B: surfaces conference links for local and google events', async () => {
    const { supabase } = createSupabaseMock({
      localRows: [sampleLocal({
        id: 'local-meet',
        conference_link: 'https://meet.google.com/local-abc',
        conference_type: 'meet',
        conference_id: 'local-abc',
      })],
      googleRows: [
        sampleExternal('google', {
          id: 'google-meet',
          source_metadata: { conferenceLink: 'https://meet.google.com/google-xyz', attendees: [{email:'private@example.org'}] },
        }),
      ],
    })

    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'all' }))

    expect(res.status).toBe(200)
    const body = await res.json()
    const local = body.events.find((e: { id: string }) => e.id === 'local-meet')
    const google = body.events.find((e: { id: string }) => e.id === 'google-meet')

    expect(local?.conference_link).toBe('https://meet.google.com/local-abc')
    expect(local?.conference_type).toBe('meet')
    expect(local?.conference_id).toBe('local-abc')
    expect(google?.source_metadata).not.toHaveProperty('attendees')
    expect(google?.conference_link).toBe('https://meet.google.com/google-xyz')
  })

  it('TC-UE-03: source=all returns merged local + canvas + google events', async () => {
    const { supabase } = createSupabaseMock({
      localRows: [sampleLocal()],
      canvasRows: [sampleExternal('canvas')],
      googleRows: [sampleExternal('google')],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'all' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(3)
  })

  it('TC-UE-03B: source=all de-dupes linked local events against external identity', async () => {
    const local = sampleLocal({ id: 'local-linked', conference_link: 'https://zoom.us/j/123', conference_type: 'zoom' })
    const canvas = sampleExternal('canvas', {
      id: 'ext-row-1',
      external_event_id: 'assignment_2001',
      source_type: 'assignment',
      title: 'Test 2',
    })

    const { supabase } = createSupabaseMock({
      localRows: [local],
      canvasRows: [canvas],
      eventLinks: [{ user_event_id: 'local-linked', external_event_id: 'ext-row-1', link_type: 'source' }],
    })

    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'all' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].provider).toBe('canvas')
    expect(body.events[0]).toMatchObject({ owned_user_event_id: 'local-linked', conference_link: 'https://zoom.us/j/123' })
  })

  it('TC-UE-03C: hides legacy local [Canvas] shadow rows when canvas external match exists', async () => {
    const localShadow = sampleLocal({
      id: 'local-shadow',
      title: '[Canvas] 💯 Quiz 3',
      start_time: '2026-03-17T14:00:00Z',
      end_time: '2026-03-17T15:00:00Z',
    })

    const canvas = sampleExternal('canvas', {
      id: 'ext-canvas-quiz3',
      title: '💯 Quiz 3',
      start_time: '2026-03-17T16:00:00Z',
      end_time: '2026-03-17T19:00:00Z',
      external_event_id: 'quiz3-evt',
      source_type: 'assignment',
    })

    const { supabase } = createSupabaseMock({
      localRows: [localShadow],
      canvasRows: [canvas],
    })

    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'all' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].provider).toBe('canvas')
  })

  it('TC-UE-04: supports source_type filter', async () => {
    const { supabase } = createSupabaseMock({
      canvasRows: [
        sampleExternal('canvas', { source_type: 'assignment', id: 'a1' }),
        sampleExternal('canvas', { source_type: 'event', id: 'e1' }),
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'canvas', source_type: 'assignment' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].source_type).toBe('assignment')
    expect(body.events[0].source_type_label).toBe('assignment')
  })

  it('TC-UE-05: supports calendarIds[] filter', async () => {
    const { supabase } = createSupabaseMock({
      googleRows: [
        sampleExternal('google', { id: 'g1', external_calendar_id: 'cal-A' }),
        sampleExternal('google', { id: 'g2', external_calendar_id: 'cal-B' }),
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'google', 'calendarIds[]': ['cal-B'] }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].external_calendar_id).toBe('cal-B')
  })

  it('TC-UE-06: enriches course context + name from external_calendars', async () => {
    const { supabase } = createSupabaseMock({
      canvasRows: [sampleExternal('canvas', { external_calendar_id: 'canvas-cal-1' })],
      calendarRows: [{ external_id: 'canvas-cal-1', context_code: 'course_123', name: 'BIO-101' }],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source: 'canvas' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events[0].course_context_code).toBe('course_123')
    expect(body.events[0].course_name).toBe('BIO-101')
  })

  it('TC-UE-07: returns 400 for invalid source_type', async () => {
    const { supabase } = createSupabaseMock({})
    mockedCreateClient.mockResolvedValue(supabase as any)
    const res = await GET(makeRequest({ source_type: 'quiz' }))
    expect(res.status).toBe(400)
  })

  it('TC-UE-07B: normalizes assignment times to point-in-time at due date (end_time)', async () => {
    // end_time = due_at is authoritative; start_time may have been unlock_at in legacy data.
    // Both the +1h artifact case and the unlock_at case collapse to end_time (due date).
    const { supabase } = createSupabaseMock({
      canvasRows: [sampleExternal('canvas', {
        id: 'legacy-a1',
        source_type: 'assignment',
        start_time: '2026-03-04T04:59:00.000Z',
        end_time: '2026-03-04T05:59:00.000Z',
      })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'canvas' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events[0].start_time).toBe('2026-03-04T05:59:00.000Z')
    expect(body.events[0].end_time).toBe('2026-03-04T05:59:00.000Z')
  })

  it('TC-UE-08: semester mode applies stable color grouping + workload block', async () => {
    const { supabase } = createSupabaseMock({
      canvasRows: [
        sampleExternal('canvas', {
          id: 'c1',
          source_type: 'assignment',
          external_calendar_id: 'course_777',
          source_metadata: { submission_state: 'submitted' },
        }),
        sampleExternal('canvas', {
          id: 'c2',
          source_type: 'event',
          external_calendar_id: 'course_777',
          external_event_id: 'canvas-event-002',
        }),
      ],
      calendarRows: [{ external_id: 'course_777', context_code: 'course_777', name: 'CS-777' }],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'canvas', semester_mode: '1', include_workload: '1' }))
    expect(res.status).toBe(200)
    const body = await res.json()

    // Both events belong to course_777 → same stable color
    expect(body.events[0].color).toBeTruthy()
    expect(body.events[0].color).toBe(body.events[1].color)
    // Assignment normalizes to end_time so it sorts after the event; find by source_type
    const assignment = body.events.find((e: { source_type: string }) => e.source_type === 'assignment')
    expect(assignment).toBeTruthy()
    expect(assignment.submission_state).toBe('submitted')
    expect(Array.isArray(body.weekly_workload)).toBe(true)
    expect(body.weekly_workload[0].total_events).toBe(2)
    expect(body.weekly_workload[0].assignments).toBe(1)
  })

  it('TC-UE-09: February reference fixture validates course mapping + completion overlays', async () => {
    const fixturePath = path.join(process.cwd(), 'app/api/unified/events/__fixtures__/february-semester-reference.json')
    const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as {
      range: { start: string; end: string }
      calendarRows: CalendarRow[]
      canvasRows: ExternalRow[]
      expected: { courseName: string; completionState: string; submissionState: string }
    }

    const { supabase } = createSupabaseMock({
      canvasRows: fixture.canvasRows,
      calendarRows: fixture.calendarRows,
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({
      source: 'canvas',
      start: fixture.range.start,
      end: fixture.range.end,
      semester_mode: '1',
    }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events[0].course_name).toBe(fixture.expected.courseName)
    expect(body.events[0].completion_state).toBe(fixture.expected.completionState)
    expect(body.events[0].submission_state).toBe(fixture.expected.submissionState)
  })

  it('TC-UE-SHARED-01: shared-only projection excludes personal local and external providers', async () => {
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: 'shared-1', name: 'Team Calendar', color: '#f97316', description: null, role: 'viewer' },
      { id: 'shared-2', name: 'Study Group', color: '#10b981', description: null, role: 'editor' },
    ])

    const { supabase } = createSupabaseMock({
      localRows: [
        sampleLocal({ id: 'personal-1', title: 'Personal Event', color: '#3b82f6' }),
        sampleLocal({ id: 'shared-viewer', title: 'Viewer Event', shared_calendar_id: 'shared-1' }),
        sampleLocal({ id: 'shared-editor', title: 'Editor Event', shared_calendar_id: 'shared-2' }),
      ],
      googleRows: [sampleExternal('google', { id: 'personal-google' })],
      canvasRows: [sampleExternal('canvas', { id: 'personal-canvas' })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    // shared_calendars_filtered=1 is required for sharedCalendarIds filtering to take
    // effect (matches production behavior in calendarUx.ts buildUnifiedEventsQuery).
    // Without it, the route returns ALL accessible shared calendars instead of the
    // filtered subset — which is the correct fallback for backwards compatibility.
    const res = await GET(makeRequest({
      source: 'all',
      include_personal: '0',
      'sharedCalendarIds[]': ['shared-1'],
      shared_calendars_filtered: '1',
    }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].id).toBe('shared-viewer')
    expect(body.events[0].shared_calendar_name).toBe('Team Calendar')
    // The calendar's colour is a fallback now, not an override: it used to be
    // applied ahead of everything else, so every member's events on a shared
    // calendar came out identical and nobody could tell whose was whose.
    expect(body.events[0].color).not.toBe('#f97316')
    expect(body.events[0].color).toMatch(/^#[0-9a-f]{6}$/)
    expect(body.events[0].is_read_only).toBe(true)
  })

  it('TC-UE-SHARED-06: two members’ course events on one calendar are told apart', async () => {
    // The reported bug: Hanna uploaded her fall schedule to the calendar she
    // shares with Ethan and every event — hers and his — came out the same
    // green, with each person's own courses indistinguishable from each other.
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: 'shared-1', name: 'Hanna & Ethan', color: '#059669', description: null, role: 'editor' },
    ])

    const HANNA = 'user-hanna'
    const ETHAN = 'user-ethan'
    const { supabase } = createSupabaseMock({
      localRows: [
        sampleLocal({ id: 'h-chem', user_id: HANNA, title: 'CHM1045 Lecture', shared_calendar_id: 'shared-1' }),
        sampleLocal({ id: 'h-psy', user_id: HANNA, title: 'PSY2012 Lecture', shared_calendar_id: 'shared-1' }),
        sampleLocal({ id: 'e-bio', user_id: ETHAN, title: 'BSC1010 Lecture', shared_calendar_id: 'shared-1' }),
        sampleLocal({ id: 'e-calc', user_id: ETHAN, title: 'MAC2311 Lecture', shared_calendar_id: 'shared-1' }),
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'local' }))
    expect(res.status).toBe(200)
    const body = await res.json()

    const colorOf = (id: string) =>
      body.events.find((event: { id: string }) => event.id === id)?.color

    // Nobody inherits the calendar's green any more.
    for (const id of ['h-chem', 'h-psy', 'e-bio', 'e-calc']) {
      expect(colorOf(id)).not.toBe('#059669')
    }
    // Each person's own courses are distinguishable.
    expect(colorOf('h-chem')).not.toBe(colorOf('h-psy'))
    expect(colorOf('e-bio')).not.toBe(colorOf('e-calc'))
    // And so are the two people.
    expect(colorOf('h-chem')).not.toBe(colorOf('e-bio'))
    expect(colorOf('h-psy')).not.toBe(colorOf('e-calc'))
  })

  it('TC-UE-SHARED-07: a colour somebody chose survives on a shared calendar', async () => {
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: 'shared-1', name: 'Hanna & Ethan', color: '#059669', description: null, role: 'editor' },
    ])
    const { supabase } = createSupabaseMock({
      localRows: [
        sampleLocal({ id: 'picked', user_id: 'user-hanna', title: 'CHM1045 Lab', color: '#ff0000', shared_calendar_id: 'shared-1' }),
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'local' }))
    const body = await res.json()
    expect(body.events[0].color).toBe('#ff0000')
  })

  it('TC-UE-SHARED-08: an imported class copied to a shared calendar appears once', async () => {
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: 'shared-1', name: 'Hanna & Ethan', color: '#059669', description: null, role: 'editor' },
    ])
    const duplicate = {
      user_id: 'user-1',
      title: 'Methods of Calculus',
      start_time: '2026-03-10T19:00:00Z',
      end_time: '2026-03-10T19:50:00Z',
      source: 'schedule_upload_ai',
    }
    const { supabase } = createSupabaseMock({
      localRows: [
        sampleLocal({ id: 'personal-copy', ...duplicate, shared_calendar_id: null }),
        sampleLocal({ id: 'shared-copy', ...duplicate, shared_calendar_id: 'shared-1' }),
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'local', include_personal: '1' }))
    const body = await res.json()

    expect(body.events.map((event: { id: string }) => event.id)).toEqual(['shared-copy'])
    expect(body.events[0].shared_calendar_id).toBe('shared-1')
  })

  it('TC-UE-SHARED-02: an explicit shared subset fails closed when an old client omits include_personal', async () => {
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: 'shared-1', name: 'Team Calendar', color: '#f97316', description: null, role: 'editor' },
    ])
    const { supabase } = createSupabaseMock({
      localRows: [
        sampleLocal({ id: 'personal-1', title: 'Personal iCal Class', source: 'ical_subscription' }),
        sampleLocal({ id: 'shared-1-event', title: 'Shared Class', shared_calendar_id: 'shared-1' }),
      ],
      googleRows: [sampleExternal('google', { id: 'personal-google' })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({
      source: 'all',
      'sharedCalendarIds[]': ['shared-1'],
      shared_calendars_filtered: '1',
    }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events.map((event: { id: string }) => event.id)).toEqual(['shared-1-event'])
  })

  it('TC-UE-SHARED-03: shared-only projection may include explicitly enabled public holidays', async () => {
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: 'shared-1', name: 'Team Calendar', color: '#f97316', description: null, role: 'editor' },
    ])
    mockedFetchPublicHolidayEvents.mockResolvedValueOnce({
      cached: false,
      fetchedAt: '2026-03-01T00:00:00.000Z',
      events: [{
        id: 'public-holiday:test',
        provider: 'google',
        title: 'Public Holiday',
        description: null,
        location: null,
        start_time: '2026-03-20T00:00:00.000Z',
        end_time: '2026-03-21T00:00:00.000Z',
        all_day: true,
        status: 'confirmed',
        source_type: 'event',
        source_type_label: 'event',
        external_event_id: 'holiday-1',
        external_calendar_id: 'holiday-calendar',
        source_metadata: { kind: 'public_holiday', public_calendar: true },
      }],
    })
    const { supabase } = createSupabaseMock({
      localRows: [sampleLocal({ id: 'shared-event', shared_calendar_id: 'shared-1' })],
      googleRows: [sampleExternal('google', { id: 'private-google-event' })],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({
      source: 'all',
      include_personal: '0',
      include_public_holidays: '1',
      'sharedCalendarIds[]': ['shared-1'],
      shared_calendars_filtered: '1',
    }))

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events.map((event: { id: string }) => event.id)).toEqual([
      'shared-event',
      'public-holiday:test',
    ])
  })

  it('TC-UE-AI-01: AI-created event appears in unified events after commit', async () => {
    // Simulates the core user scenario: AI assistant creates an event via commitEvent,
    // and the next GET /api/unified/events call for that day returns the new event.
    // This would fail if the query filtered by a field that commitEvent doesn't set
    // (e.g. source, kind) or if RLS blocked the read.
    const aiEvent = sampleLocal({
      id: 'ai-created-1',
      title: 'Meeting with Professor',
      source: 'ai',
      status: 'confirmed',
    })

    const { supabase } = createSupabaseMock({ localRows: [aiEvent] })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'all', include_personal: '1' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].id).toBe('ai-created-1')
    expect(body.events[0].title).toBe('Meeting with Professor')
  })

  it('TC-UE-FILTER-01: personal toggle off hides non-shared events', async () => {
    const { supabase } = createSupabaseMock({
      localRows: [
        sampleLocal({ id: 'personal-1', title: 'My Event' }),
        sampleLocal({ id: 'personal-2', title: 'Another Event' }),
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'local', include_personal: '0' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    // Personal events should be hidden when include_personal=0
    expect(body.events).toHaveLength(0)
  })

  it('TC-UE-FILTER-02: personal toggle on shows non-shared events', async () => {
    const { supabase } = createSupabaseMock({
      localRows: [
        sampleLocal({ id: 'personal-1', title: 'My Event' }),
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase as any)

    const res = await GET(makeRequest({ source: 'local', include_personal: '1' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.events).toHaveLength(1)
    expect(body.events[0].id).toBe('personal-1')
  })
})
