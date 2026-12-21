import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listCalendars, listEvents, listAssignments, type CanvasConnection } from './canvas'
import { markStaleEvents } from './types'

const MOCK_CONNECTION: CanvasConnection = {
  id: 'conn-1',
  userId: 'user-1',
  institutionBaseUrl: 'https://canvas.test.edu',
  accessToken: 'token-abc',
  syncCursor: null,
}

const MOCK_COURSE = { id: 42, name: 'CS101', enrollment_state: 'active' }

const MOCK_EVENT = {
  id: 1001,
  title: 'Lecture',
  start_at: '2026-03-02T14:00:00Z',
  end_at: '2026-03-02T15:30:00Z',
  context_code: 'course_42',
  workflow_state: 'active',
  all_day: false,
  description: '<p>Bring laptops</p>',
  html_url: 'https://canvas.test.edu/events/1001',
}

const MOCK_ASSIGNMENT = {
  id: 2001,
  name: 'Problem Set 1',
  due_at: '2026-03-05T23:59:00Z',
  unlock_at: '2026-03-05T19:59:00Z',
  course_id: 42,
  workflow_state: 'published',
  description: '<b>Submit via Canvas</b>',
  html_url: 'https://canvas.test.edu/assignments/2001',
  points_possible: 100,
  submission_types: ['online_upload'],
}

type MockResponseOptions = {
  status?: number
  link?: string | null
}

function createMockResponse(data: unknown, options: MockResponseOptions = {}): Response {
  const status = options.status ?? 200
  const headers = {
    get: (name: string) => {
      if (name.toLowerCase() === 'link') return options.link ?? null
      return null
    },
  }

  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    headers,
  } as unknown as Response
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('canvas.ts', () => {
  it('TC-CA-01: listCalendars returns courses + personal calendar', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse([MOCK_COURSE]))

    const result = await listCalendars(MOCK_CONNECTION)
    expect(result).toHaveLength(2)
    expect(result.find((c) => c.contextCode === 'course_42')).toBeTruthy()
    const personal = result.find((c) => c.contextCode === 'user_self')
    expect(personal?.isPrimary).toBe(true)
  })

  it('TC-CA-02: listCalendars follows pagination', async () => {
    fetchMock
      .mockResolvedValueOnce(
        createMockResponse([MOCK_COURSE], {
          link: '<https://canvas.test.edu/api/v1/courses?page=2>; rel="next"',
        })
      )
      .mockResolvedValueOnce(createMockResponse([{ id: 43, name: 'Math201' }]))

    const result = await listCalendars(MOCK_CONNECTION)
    expect(result).toHaveLength(3)
  })

  it('TC-CA-03: listCalendars throws CANVAS_AUTH_EXPIRED on 401', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse({}, { status: 401 }))

    await expect(listCalendars(MOCK_CONNECTION)).rejects.toThrow('CANVAS_AUTH_EXPIRED')
  })

  it('TC-CA-04: listEvents transforms correctly', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse([MOCK_EVENT]))

    const result = await listEvents(MOCK_CONNECTION, ['course_42'], {
      start: new Date('2026-03-02T00:00:00Z'),
      end: new Date('2026-03-03T00:00:00Z'),
    })

    expect(result[0]?.sourceType).toBe('event')
    expect(result[0]?.description).toBe('Bring laptops')
    expect(result[0]?.contentHash).toBeTruthy()
    expect(result[0]?.externalEventId).toBe('1001')
  })

  it('TC-CA-05: listEvents batches context_codes in groups of 10', async () => {
    fetchMock.mockResolvedValue(createMockResponse([]))

    const contextCodes = Array.from({ length: 15 }, (_, i) => `course_${i + 1}`)
    await listEvents(MOCK_CONNECTION, contextCodes, {
      start: new Date('2026-03-02T00:00:00Z'),
      end: new Date('2026-03-03T00:00:00Z'),
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('TC-CA-05B: listEvents isolates forbidden context_codes on 403 and keeps accessible contexts', async () => {
    const diagnostics: { calendar_events?: { forbidden_course_ids?: number[]; forbidden_context_codes?: string[] } } = {}

    const courseEvent = {
      ...MOCK_EVENT,
      id: 1002,
      context_code: 'course_1',
    }

    fetchMock
      // Initial mixed batch request: forbidden
      .mockResolvedValueOnce(createMockResponse({}, { status: 403 }))
      // Split half 1: course_1 succeeds
      .mockResolvedValueOnce(createMockResponse([courseEvent]))
      // Split half 2: user_self forbidden
      .mockResolvedValueOnce(createMockResponse({}, { status: 403 }))

    const result = await listEvents(
      MOCK_CONNECTION,
      ['course_1', 'user_self'],
      {
        start: new Date('2026-03-02T00:00:00Z'),
        end: new Date('2026-03-03T00:00:00Z'),
      },
      diagnostics
    )

    expect(result.map((e) => e.externalCalendarId)).toContain('course_1')
    expect(diagnostics.calendar_events?.forbidden_context_codes).toContain('user_self')
    expect(diagnostics.calendar_events?.forbidden_context_codes).not.toContain('course_1')
  })

  it('TC-CA-06: listAssignments transforms correctly — start anchored to due_at', async () => {
    // start_time and end_time are both due_at; unlock_at is kept in source_metadata only.
    fetchMock.mockResolvedValueOnce(createMockResponse([MOCK_ASSIGNMENT]))

    const result = await listAssignments(MOCK_CONNECTION, [42], {
      start: new Date('2026-03-01T00:00:00Z'),
      end: new Date('2026-03-06T00:00:00Z'),
    })

    expect(result[0]?.sourceType).toBe('assignment')
    expect(result[0]?.externalEventId).toBe('assignment_2001')
    expect(new Date(result[0]?.startTime).toISOString()).toBe('2026-03-05T23:59:00.000Z')
    expect(new Date(result[0]?.endTime).toISOString()).toBe('2026-03-05T23:59:00.000Z')
    expect(result[0]?.description).toBe('Submit via Canvas')
    expect(result[0]?.sourceMetadata).toMatchObject({
      due_at: '2026-03-05T23:59:00Z',
      points_possible: 100,
      submission_types: ['online_upload'],
    })
  })

  it('TC-CA-07: listAssignments filters by window', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse([MOCK_ASSIGNMENT]))

    const result = await listAssignments(MOCK_CONNECTION, [42], {
      start: new Date('2026-03-10T00:00:00Z'),
      end: new Date('2026-03-11T00:00:00Z'),
    })

    expect(result).toEqual([])
  })

  it('TC-CA-07B: due-only assignments remain point-in-time (no synthetic +1h)', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse([{ ...MOCK_ASSIGNMENT, unlock_at: null }]))

    const result = await listAssignments(MOCK_CONNECTION, [42], {
      start: new Date('2026-03-01T00:00:00Z'),
      end: new Date('2026-03-06T00:00:00Z'),
    })

    expect(new Date(result[0]?.startTime).toISOString()).toBe('2026-03-05T23:59:00.000Z')
    expect(new Date(result[0]?.endTime).toISOString()).toBe('2026-03-05T23:59:00.000Z')
  })

  it('TC-CA-07C: a midnight-UTC (date-only) due anchors at noon UTC and is all-day', async () => {
    // Regression: "due Wednesday" with no time stored as UTC midnight rendered
    // as Tuesday evening in US Eastern. Anchor at noon UTC and flag all-day.
    fetchMock.mockResolvedValueOnce(
      createMockResponse([{ ...MOCK_ASSIGNMENT, due_at: '2026-07-08T00:00:00Z' }]),
    )

    const result = await listAssignments(MOCK_CONNECTION, [42], {
      start: new Date('2026-07-01T00:00:00Z'),
      end: new Date('2026-07-31T00:00:00Z'),
    })

    expect(new Date(result[0]?.startTime).toISOString()).toBe('2026-07-08T12:00:00.000Z')
    expect(result[0]?.allDay).toBe(true)
    const easternDay = new Date(result[0]?.startTime).toLocaleDateString('en-US', {
      timeZone: 'America/New_York',
      day: 'numeric',
    })
    expect(easternDay).toBe('8')
  })

  it('TC-CA-08: buildContentHash is stable', async () => {
    fetchMock.mockResolvedValue(createMockResponse([MOCK_EVENT]))

    const first = await listEvents(MOCK_CONNECTION, ['course_42'], {
      start: new Date('2026-03-02T00:00:00Z'),
      end: new Date('2026-03-03T00:00:00Z'),
    })

    fetchMock.mockResolvedValueOnce(createMockResponse([MOCK_EVENT]))

    const second = await listEvents(MOCK_CONNECTION, ['course_42'], {
      start: new Date('2026-03-02T00:00:00Z'),
      end: new Date('2026-03-03T00:00:00Z'),
    })

    expect(first[0]?.contentHash).toBe(second[0]?.contentHash)
  })

  it('TC-CA-09: stripHtml handles null input', async () => {
    fetchMock.mockResolvedValueOnce(createMockResponse([{ ...MOCK_EVENT, description: null }]))

    const result = await listEvents(MOCK_CONNECTION, ['course_42'], {
      start: new Date('2026-03-02T00:00:00Z'),
      end: new Date('2026-03-03T00:00:00Z'),
    })

    expect(result[0]?.description).toBeNull()
  })

  it('TC-CA-10: markStaleEvents does not run with empty seenIds', async () => {
    const supabase = {
      from: vi.fn(),
    }

    const count = await markStaleEvents(
      supabase as unknown as Parameters<typeof markStaleEvents>[0],
      'user-1',
      'canvas',
      [],
      new Date('2026-03-01T00:00:00Z'),
      new Date('2026-03-02T00:00:00Z')
    )

    expect(count).toBe(0)
    expect(supabase.from).not.toHaveBeenCalled()
  })
})
