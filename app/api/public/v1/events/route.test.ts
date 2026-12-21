import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateApiKey } from '@/lib/auth/apiKey'

const mockMaybeSingle = vi.fn()
const mockInsertSingle = vi.fn()
const mockInsert = vi.fn()
const mockReplay = vi.fn()
const mockOr = vi.fn()

// Rows returned by commitEvent's conflict pre-check (select … lt … gt on user_events)
let conflictRows: unknown[] = []
// Rows returned by the GET list query
let listRows: unknown[] = []
// Shared calendars the key's user owns (drives calendar_id validation)
let ownedCalendars: unknown[] = []
let ownerTimezone: string | null = 'America/New_York'

const mockFrom = vi.fn((table: string) => {
  if (table === 'api_keys') {
    return {
      select: vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle: mockMaybeSingle })) })),
      update: vi.fn(() => ({ eq: vi.fn(() => Promise.resolve({ error: null })) })),
    }
  }
  if (table === 'user_events') {
    let insertedRows: unknown[] | null = null
    let listing = false
    const builder: any = {
      insert: vi.fn((payload: unknown) => {
        mockInsert(payload)
        insertedRows = Array.isArray(payload) ? payload : [payload]
        return builder
      }),
      select: vi.fn(() => builder),
      single: mockInsertSingle,
      maybeSingle: mockReplay,
      eq: vi.fn(() => builder),
      neq: vi.fn(() => builder),
      in: vi.fn(() => builder),
      or: vi.fn((filter: string) => {
        mockOr(filter)
        if (!filter.startsWith('all_day')) listing = true
        return builder
      }),
      lt: vi.fn(() => builder),
      gt: vi.fn(() => builder),
      order: vi.fn(() => builder),
      limit: vi.fn(() => builder),
      then: (resolve: any) => {
        const data = insertedRows
          ? insertedRows.map((row: any) => ({ status: 'confirmed', ...row }))
          : listing ? listRows : conflictRows
        return Promise.resolve({ data, error: null, count: Array.isArray(data) ? data.length : 0 }).then(resolve)
      },
    }
    return builder
  }
  if (table === 'shared_calendars' || table === 'shared_calendar_members') {
    const rows = table === 'shared_calendars' ? ownedCalendars : []
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      not: vi.fn(() => chain),
      then: (resolve: any) => Promise.resolve({ data: rows, error: null }).then(resolve),
    }
    return chain
  }
  if (table === 'user_settings') {
    const chain: any = {
      select: vi.fn(() => chain),
      eq: vi.fn(() => chain),
      maybeSingle: vi.fn(() => Promise.resolve({ data: ownerTimezone ? { timezone: ownerTimezone } : null, error: null })),
      single: vi.fn(() => Promise.resolve({ data: ownerTimezone ? { timezone: ownerTimezone } : null, error: null })),
    }
    return chain
  }
  // audit_events, reminder queue tables, etc. — accept writes silently
  const passive: any = {
    insert: vi.fn(() => passive),
    upsert: vi.fn(() => passive),
    update: vi.fn(() => passive),
    delete: vi.fn(() => passive),
    select: vi.fn(() => passive),
    eq: vi.fn(() => passive),
    in: vi.fn(() => passive),
    maybeSingle: vi.fn(() => Promise.resolve({ data: null, error: null })),
    single: vi.fn(() => Promise.resolve({ data: null, error: null })),
    then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
  }
  return passive
})
const mockSupabase = { from: mockFrom, auth: { getUser: vi.fn() } }

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockSupabase }))

import { GET, POST } from './route'

const { key: VALID_KEY } = generateApiKey()

function makeRequest(body: unknown, authHeader?: string): Request {
  return new Request('https://example.com/api/public/v1/events', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authHeader ? { authorization: authHeader } : {}),
    },
    body: JSON.stringify(body),
  })
}

const VALID_BODY = {
  title: 'Standup',
  start_time: '2026-07-15T15:00:00.000Z',
  end_time: '2026-07-15T15:30:00.000Z',
}

function keyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'key-1',
    user_id: 'user-1',
    scopes: ['agent:read', 'agent:write'],
    revoked_at: null,
    expires_at: null,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  conflictRows = []
  listRows = []
  ownedCalendars = []
  ownerTimezone = 'America/New_York'
  mockReplay.mockResolvedValue({ data: null, error: null })
  mockMaybeSingle.mockResolvedValue({ data: keyRow(), error: null })
  mockInsertSingle.mockResolvedValue({
    data: {
      id: 'evt-1',
      title: 'Standup',
      description: null,
      start_time: VALID_BODY.start_time,
      end_time: VALID_BODY.end_time,
      status: 'confirmed',
    },
    error: null,
  })
})

describe('POST /api/public/v1/events auth', () => {
  it('TC-PV-01: missing Authorization header → 401', async () => {
    const res = await POST(makeRequest(VALID_BODY))
    expect(res.status).toBe(401)
  })

  it('TC-PV-02: key without the sc- prefix → 401', async () => {
    const res = await POST(makeRequest(VALID_BODY, 'Bearer not-a-scholarcal-key'))
    expect(res.status).toBe(401)
  })

  it('TC-PV-03: expired key → 401', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: keyRow({ expires_at: new Date(Date.now() - 1000).toISOString() }),
      error: null,
    })
    const res = await POST(makeRequest(VALID_BODY, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(401)
  })

  it('TC-PV-04: revoked key → 401', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: keyRow({ revoked_at: new Date().toISOString() }),
      error: null,
    })
    const res = await POST(makeRequest(VALID_BODY, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(401)
  })

  it('TC-PV-05: key without agent:write scope → 403', async () => {
    mockMaybeSingle.mockResolvedValue({
      data: keyRow({ scopes: ['agent:read'] }),
      error: null,
    })
    const res = await POST(makeRequest(VALID_BODY, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(403)
  })

  it('TC-PV-07: invalid body → 400', async () => {
    const res = await POST(makeRequest({ title: '' }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(400)
  })
})

describe('POST /api/public/v1/events commit semantics', () => {
  it('TC-PV-06: valid key creates the event through commitEvent → 201', async () => {
    const res = await POST(makeRequest(VALID_BODY, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(201)
    const payload = await res.json()
    expect(payload.success).toBe(true)
    expect(payload.data.id).toBe('evt-1')
    expect(payload.data.status).toBe('confirmed')
    // committed via commitEvent with the API source attributed
    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'user-1', source: 'api' }),
    )
  })

  it('TC-PV-08: overlapping event → 409 with conflicts payload', async () => {
    conflictRows = [
      {
        id: 'evt-existing',
        title: 'Existing meeting',
        start_time: VALID_BODY.start_time,
        end_time: VALID_BODY.end_time,
        status: 'confirmed',
      },
    ]

    const res = await POST(makeRequest(VALID_BODY, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(409)
    const payload = await res.json()
    expect(payload.conflicts).toHaveLength(1)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('TC-PV-09: force=true bypasses the conflict check', async () => {
    conflictRows = [
      {
        id: 'evt-existing',
        title: 'Existing meeting',
        start_time: VALID_BODY.start_time,
        end_time: VALID_BODY.end_time,
        status: 'confirmed',
      },
    ]

    const res = await POST(makeRequest({ ...VALID_BODY, force: true }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(201)
    expect(mockInsert).toHaveBeenCalled()
  })
})

const BUSINESS_ID = '33333333-3333-3333-3333-333333333333'
const IDEMPOTENCY_KEY = '44444444-4444-4444-4444-444444444444'

describe('POST /api/public/v1/events calendar targeting', () => {
  it('TC-PV-10: calendar_id of an owned shared calendar lands the event there', async () => {
    ownedCalendars = [{ id: BUSINESS_ID, name: 'Business', color: null, description: null }]
    mockInsertSingle.mockResolvedValue({
      data: { id: 'evt-2', title: 'Outreach', start_time: VALID_BODY.start_time, end_time: VALID_BODY.end_time, status: 'confirmed', shared_calendar_id: BUSINESS_ID },
      error: null,
    })
    const res = await POST(makeRequest({ ...VALID_BODY, title: 'Outreach', calendar_id: BUSINESS_ID }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(201)
    expect((await res.json()).data.calendar_id).toBe(BUSINESS_ID)
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-1', shared_calendar_id: BUSINESS_ID }))
  })

  it('TC-PV-11: a calendar the user cannot access is 404 and nothing is written', async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, calendar_id: BUSINESS_ID }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(404)
    expect((await res.json()).code).toBe('CALENDAR_NOT_FOUND')
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('TC-PV-12: "personal" and omitted calendar_id both write the Personal calendar', async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, calendar_id: 'personal' }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(201)
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ shared_calendar_id: null }))
  })

  it('TC-PV-13: a malformed calendar_id is 400', async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, calendar_id: 'Business' }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(400)
  })
})

describe('POST /api/public/v1/events recurrence + idempotency', () => {
  it('TC-PV-14: recurrence_rule expands into one series insert (root + occurrences)', async () => {
    const res = await POST(makeRequest({
      ...VALID_BODY,
      recurrence_rule: 'FREQ=WEEKLY;BYDAY=TU,TH;COUNT=4',
    }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(201)
    const payload = await res.json()
    expect(payload.data.occurrence_count).toBe(4)
    expect(mockInsert).toHaveBeenCalledTimes(1)
    const rows = mockInsert.mock.calls[0][0] as Array<Record<string, unknown>>
    expect(rows).toHaveLength(4)
    expect(rows[0]).toMatchObject({ is_recurring: true, recurrence_rule: 'FREQ=WEEKLY;BYDAY=TU,TH;COUNT=4', parent_event_id: null })
    expect(rows.slice(1).every((row) => row.parent_event_id === rows[0].id)).toBe(true)
    // 15:00Z = 11:00 New York; wall-clock time kept on each matching date (Wed 15th is skipped).
    expect(rows.map((row) => row.start_time)).toEqual([
      '2026-07-16T15:00:00.000Z', '2026-07-21T15:00:00.000Z', '2026-07-23T15:00:00.000Z', '2026-07-28T15:00:00.000Z',
    ])
  })

  it('TC-PV-15: an unbounded or unsupported recurrence_rule is 400', async () => {
    expect((await POST(makeRequest({ ...VALID_BODY, recurrence_rule: 'FREQ=WEEKLY' }, `Bearer ${VALID_KEY}`))).status).toBe(400)
    expect((await POST(makeRequest({ ...VALID_BODY, recurrence_rule: 'FREQ=HOURLY;COUNT=2' }, `Bearer ${VALID_KEY}`))).status).toBe(400)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('TC-PV-16: a retried idempotency_key replays the original event instead of 409/duplicate', async () => {
    mockReplay.mockResolvedValue({
      data: { id: 'evt-1', title: 'Standup', start_time: VALID_BODY.start_time, end_time: VALID_BODY.end_time, status: 'confirmed', shared_calendar_id: null },
      error: null,
    })
    const res = await POST(makeRequest({ ...VALID_BODY, idempotency_key: IDEMPOTENCY_KEY }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ idempotent: true, data: { id: 'evt-1', calendar_id: 'personal' } })
    expect(mockInsert).not.toHaveBeenCalled()
  })

  it('TC-PV-17: a first-time idempotency_key is stored as the command id', async () => {
    const res = await POST(makeRequest({ ...VALID_BODY, idempotency_key: IDEMPOTENCY_KEY }, `Bearer ${VALID_KEY}`))
    expect(res.status).toBe(201)
    expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ last_command_id: IDEMPOTENCY_KEY }))
  })
})

function listRequest(query: string, authHeader = `Bearer ${VALID_KEY}`) {
  return new Request(`https://example.com/api/public/v1/events?${query}`, { headers: { authorization: authHeader } })
}
const RANGE = 'start=2026-07-15T00:00:00.000Z&end=2026-07-22T00:00:00.000Z'

describe('GET /api/public/v1/events', () => {
  it('TC-PV-18: requires a valid key and agent:read', async () => {
    expect((await GET(listRequest(RANGE, 'Bearer nope'))).status).toBe(401)
    mockMaybeSingle.mockResolvedValue({ data: keyRow({ scopes: ['agent:write'] }), error: null })
    expect((await GET(listRequest(RANGE))).status).toBe(403)
  })

  it('TC-PV-19: rejects missing or oversized ranges', async () => {
    expect((await GET(listRequest('start=2026-07-15T00:00:00.000Z'))).status).toBe(400)
    expect((await GET(listRequest('start=2026-01-01T00:00:00.000Z&end=2026-07-01T00:00:00.000Z'))).status).toBe(400)
  })

  it('TC-PV-20: returns events with ids, scoped to the owner plus accessible shared calendars', async () => {
    ownedCalendars = [{ id: BUSINESS_ID, name: 'Business', color: null, description: null }]
    listRows = [
      { id: 'evt-1', user_id: 'user-1', title: 'Class', start_time: '2026-07-15T14:00:00Z', end_time: '2026-07-15T15:00:00Z', status: 'confirmed', shared_calendar_id: null, version: 2 },
      { id: 'evt-2', user_id: 'user-1', title: 'Outreach', start_time: '2026-07-16T23:00:00Z', end_time: '2026-07-17T01:00:00Z', status: 'confirmed', shared_calendar_id: BUSINESS_ID, recurrence_rule: 'FREQ=WEEKLY;COUNT=4' },
    ]
    const res = await GET(listRequest(RANGE))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.map((event: { id: string; calendar_id: string }) => [event.id, event.calendar_id])).toEqual([
      ['evt-1', 'personal'], ['evt-2', BUSINESS_ID],
    ])
    expect(body.truncated).toBe(false)
    expect(mockOr).toHaveBeenCalledWith(`and(user_id.eq.user-1,shared_calendar_id.is.null),shared_calendar_id.in.(${BUSINESS_ID})`)
  })

  it('TC-PV-21: calendar_id narrows to one accessible calendar; an inaccessible one is 404', async () => {
    expect((await GET(listRequest(`${RANGE}&calendar_id=${BUSINESS_ID}`))).status).toBe(404)
    ownedCalendars = [{ id: BUSINESS_ID, name: 'Business', color: null, description: null }]
    expect((await GET(listRequest(`${RANGE}&calendar_id=${BUSINESS_ID}`))).status).toBe(200)
    expect(mockOr).toHaveBeenLastCalledWith(`shared_calendar_id.eq.${BUSINESS_ID}`)
    expect((await GET(listRequest(`${RANGE}&calendar_id=personal`))).status).toBe(200)
    expect(mockOr).toHaveBeenLastCalledWith('and(user_id.eq.user-1,shared_calendar_id.is.null)')
  })
})

vi.mock('@/lib/publicApi/connectedEvents', () => ({
  publicConnectedEvents: vi.fn(async () => ({
    events: [{ title: 'Holiday', provider: 'google', view_only: true, start_time: '2026-07-15T10:00:00Z' }],
    partial: false,
  })),
}))

it('AST-039 includes provider rows on opt-in', async () => {
  const response = await GET(listRequest(RANGE + '&include_connected=true'))
  expect((await response.json()).data).toContainEqual(expect.objectContaining({ provider: 'google', view_only: true }))
})

it('AST-039 keeps default and single-calendar reads scoped', async () => {
  for (const suffix of ['', '&include_connected=false', '&calendar_id=personal&include_connected=true']) {
    const body = await (await GET(listRequest(RANGE + suffix))).json()
    expect(body.data).not.toContainEqual(expect.objectContaining({ view_only: true }))
    expect(body).not.toHaveProperty('connected_partial')
  }
})
