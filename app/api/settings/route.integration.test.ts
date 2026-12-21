/**
 * TC-SET-01: GET returns defaults on first access (no existing row)
 * TC-SET-02: GET returns existing settings for returning user
 * TC-SET-03: PATCH with valid partial settings returns updated settings
 * TC-SET-04: PATCH with invalid value (bad enum) returns 400
 * TC-SET-05: PATCH with no updatable fields returns 400
 * TC-SET-06: GET when unauthenticated returns 401
 * TC-SET-07: PATCH when unauthenticated returns 401
 * TC-SET-08: PATCH with invalid color format returns 400
 * TC-SET-09: PATCH with invalid quiet_hours format returns 400
 * TC-SET-10: PATCH with out-of-range duration returns 400
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { GET, PATCH } from './route'
import { SETTINGS_DEFAULTS } from '@/lib/settings/schema'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
const mockedCreateClient = vi.mocked(createClient)

// ── Mock factory ──────────────────────────────────────────────────────────────

type MockOpts = {
  userId?: string | null
  existingRow?: Record<string, unknown> | null
  fetchError?: { code?: string; message: string } | null
  upsertRow?: Record<string, unknown> | null
  upsertError?: { message: string } | null
}

function makeRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'row-uuid-1',
    user_id: 'user-abc',
    created_at: '2026-02-26T00:00:00Z',
    updated_at: '2026-02-26T00:00:00Z',
    ...SETTINGS_DEFAULTS,
    ...overrides,
  }
}

function makeSupabase(opts: MockOpts) {
  const {
    userId = 'user-abc',
    existingRow = makeRow(),
    fetchError = null,
    upsertRow = makeRow(),
    upsertError = null,
  } = opts

  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: userId ? { id: userId } : null },
      error: userId ? null : { message: 'No session' },
    })),
  }

  // Single-row chainable builder for GET .select().eq().single()
  const singleBuilder = {
    single: vi.fn(async () => ({
      data: fetchError ? null : existingRow,
      error: fetchError ?? null,
    })),
  }
  const eqBuilder = {
    eq: vi.fn(() => singleBuilder),
  }
  const selectForGet = vi.fn(() => eqBuilder)

  // Upsert chainable builder for PATCH .upsert().select().single()
  const upsertSingleBuilder = {
    single: vi.fn(async () => ({
      data: upsertError ? null : upsertRow,
      error: upsertError ?? null,
    })),
  }
  const upsertSelectBuilder = {
    select: vi.fn(() => upsertSingleBuilder),
  }

  // INSERT chainable builder (for GET when row doesn't exist)
  const insertSingleBuilder = {
    single: vi.fn(async () => ({
      data: upsertError ? null : upsertRow,
      error: upsertError ?? null,
    })),
  }
  const insertSelectBuilder = {
    select: vi.fn(() => insertSingleBuilder),
  }

  // UPDATE chainable builder for PATCH .update().eq().select().single()
  const updateSingleBuilder = {
    single: vi.fn(async () => ({
      data: upsertError ? null : upsertRow,
      error: upsertError ?? null,
    })),
  }
  const updateSelectBuilder = {
    select: vi.fn(() => updateSingleBuilder),
  }
  const updateEqBuilder = {
    eq: vi.fn(() => updateSelectBuilder),
  }

  const from = vi.fn((_table: string) => ({
    select: selectForGet,
    upsert: vi.fn(() => upsertSelectBuilder),
    insert: vi.fn(() => insertSelectBuilder),
    update: vi.fn(() => updateEqBuilder),
  }))

  return { auth, from } as any
}

// ── GET tests ─────────────────────────────────────────────────────────────────

describe('GET /api/settings', () => {
  beforeEach(() => vi.clearAllMocks())

  // TC-SET-06: unauthenticated → 401
  it('TC-SET-06: returns 401 when unauthenticated', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({ userId: null }))
    const res = await GET(new Request('http://localhost/api/settings'))
    expect(res.status).toBe(401)
  })

  // TC-SET-02: existing settings row returned correctly
  it('TC-SET-02: returns existing settings for authenticated user', async () => {
    const row = makeRow({ timezone: 'America/Chicago', week_start: 'monday' })
    mockedCreateClient.mockResolvedValue(makeSupabase({ existingRow: row }))
    const res = await GET(new Request('http://localhost/api/settings'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.settings.timezone).toBe('America/Chicago')
    expect(body.settings.week_start).toBe('monday')
    // DB internals should be stripped
    expect(body.settings.id).toBeUndefined()
    expect(body.settings.user_id).toBeUndefined()
    expect(body.settings.created_at).toBeUndefined()
  })

  // TC-SET-01: no row found → upsert defaults and return them
  it('TC-SET-01: upserts defaults on first access and returns them', async () => {
    const supabase = makeSupabase({
      existingRow: null,
      fetchError: { code: 'PGRST116', message: 'No rows returned' },
      upsertRow: makeRow(), // insert builder returns defaults row
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await GET(new Request('http://localhost/api/settings'))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.settings.timezone).toBe(SETTINGS_DEFAULTS.timezone)
    expect(body.settings.week_start).toBe(SETTINGS_DEFAULTS.week_start)
    expect(body.settings.notify_in_app).toBe(SETTINGS_DEFAULTS.notify_in_app)
  })

  // non-PGRST116 DB error → 500
  it('returns 500 on unexpected DB error', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({
      fetchError: { message: 'connection error' },
    }))
    const res = await GET(new Request('http://localhost/api/settings'))
    expect(res.status).toBe(500)
  })
})

// ── PATCH tests ───────────────────────────────────────────────────────────────

describe('PATCH /api/settings', () => {
  beforeEach(() => vi.clearAllMocks())

  // TC-SET-07: unauthenticated → 401
  it('TC-SET-07: returns 401 when unauthenticated', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({ userId: null }))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timezone: 'America/New_York' }),
    }))
    expect(res.status).toBe(401)
  })

  // TC-SET-03: valid partial update
  it('TC-SET-03: valid PATCH returns updated settings', async () => {
    const updatedRow = makeRow({ timezone: 'America/New_York', week_start: 'monday' })
    mockedCreateClient.mockResolvedValue(makeSupabase({ upsertRow: updatedRow }))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timezone: 'America/New_York', week_start: 'monday' }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.settings.timezone).toBe('America/New_York')
    expect(body.settings.week_start).toBe('monday')
    expect(body.settings.user_id).toBeUndefined()
  })

  // TC-SET-04: invalid enum value
  it('TC-SET-04: returns 400 for invalid week_start value', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ week_start: 'wednesday' }),
    }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/[Vv]alidation/)
  })

  // TC-SET-05: empty body
  it('TC-SET-05: returns 400 when no updatable fields provided', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/No fields/)
  })

  // TC-SET-08: invalid color format
  it('TC-SET-08: returns 400 for invalid hex color', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ default_event_color: 'red' }),
    }))
    expect(res.status).toBe(400)
  })

  // TC-SET-09: invalid quiet_hours format
  it('TC-SET-09: returns 400 for invalid quiet_hours_start format', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ quiet_hours_start: '10pm' }),
    }))
    expect(res.status).toBe(400)
  })

  // TC-SET-10: out-of-range duration
  it('TC-SET-10: returns 400 for default_event_duration_minutes below minimum', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ default_event_duration_minutes: 2 }),
    }))
    expect(res.status).toBe(400)
  })

  // malformed JSON
  it('returns 400 for malformed JSON body', async () => {
    mockedCreateClient.mockResolvedValue(makeSupabase({}))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: 'not-json',
    }))
    expect(res.status).toBe(400)
  })

  // null color (clear color)
  it('accepts null for default_event_color (clear color)', async () => {
    const updatedRow = makeRow({ default_event_color: null })
    mockedCreateClient.mockResolvedValue(makeSupabase({ upsertRow: updatedRow }))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ default_event_color: null }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.settings.default_event_color).toBeNull()
  })

  // reminder minutes array
  it('accepts valid default_reminder_minutes array', async () => {
    const updatedRow = makeRow({ default_reminder_minutes: [10, 30, 1440] })
    mockedCreateClient.mockResolvedValue(makeSupabase({ upsertRow: updatedRow }))
    const res = await PATCH(new Request('http://localhost/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ default_reminder_minutes: [10, 30, 1440] }),
    }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.settings.default_reminder_minutes).toEqual([10, 30, 1440])
  })
})
