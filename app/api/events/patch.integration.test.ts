/**
 * TC-META-03: PATCH updates location/description/reminders/recurrence
 * TC-META-05: PATCH updates color and tags for existing event
 * TC-META-06: (API contract) update payload contains color/tag values
 *
 * Tests the PATCH handler exported from app/api/events/route.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { PATCH } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/sharedCalendars/access', () => ({
  canWriteToSharedCalendar: vi.fn(),
  getAccessibleEventForUser: vi.fn(),
  listAccessibleSharedCalendars: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { getAccessibleEventForUser, canWriteToSharedCalendar } from '@/lib/sharedCalendars/access'
const mockedCreateClient = vi.mocked(createClient)
const mockedGetAccessibleEventForUser = vi.mocked(getAccessibleEventForUser)
const mockedCanWriteToSharedCalendar = vi.mocked(canWriteToSharedCalendar)

// Valid UUIDs for tests
const EVENT_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
const USER_ID  = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'

// ── Mock factory ─────────────────────────────────────────────────────────────

function makeSupabase(opts: {
  userId?: string | null
  updatedEvent?: unknown | null
  updateError?: string | null
  updateErrorCode?: string | null
  auditError?: string | null
}) {
  const {
    userId = USER_ID,
    updatedEvent = { id: EVENT_ID, title: 'Meeting', status: 'confirmed', user_id: USER_ID },
    updateError = null,
    updateErrorCode = null,
    auditError = null,
  } = opts

  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: userId ? { id: userId } : null },
      error: userId ? null : { message: 'No session' },
    })),
  }

  const auditInsert = vi.fn(async () => ({
    error: auditError ? { message: auditError } : null,
  }))

  // Chainable update builder: .update(payload).eq(id).eq(userId).select(*).single()
  const updateBuilder: Record<string, unknown> = {}
  updateBuilder.eq = vi.fn(() => updateBuilder)
  updateBuilder.select = vi.fn(() => updateBuilder)
  updateBuilder.single = vi.fn(async () => ({
    data: updateError ? null : updatedEvent,
    error: updateError ? { message: updateError, code: updateErrorCode ?? undefined } : null,
  }))
  updateBuilder.maybeSingle = vi.fn(async () => ({
    data: updateError ? null : updatedEvent,
    error: updateError ? { message: updateError, code: updateErrorCode ?? undefined } : null,
  }))

  const from = vi.fn((table: string) => {
    if (table === 'user_events') {
      return { update: vi.fn(() => updateBuilder) }
    }
    if (table === 'audit_events') {
      return { insert: auditInsert }
    }
    return {}
  })

  return { supabase: { auth, from } as any, auditInsert, updateBuilder }
}

function makeRequest(body: unknown) {
  return new Request('http://localhost/api/events', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('PATCH /api/events', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedGetAccessibleEventForUser.mockResolvedValue({
      event: { id: EVENT_ID, user_id: USER_ID, shared_calendar_id: null, status: 'confirmed' },
      role: null,
      canRead: true,
      canWrite: true,
    })
    mockedCanWriteToSharedCalendar.mockResolvedValue({ allowed: true, role: 'editor' })
  })

  it('TC-META-AUTH: returns 401 when unauthenticated', async () => {
    const { supabase } = makeSupabase({ userId: null })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, location: 'Room 101' }))
    expect(res.status).toBe(401)
  })

  // EVT-016: an edit made on a later year of a series with no end.
  it('EVT-016: renaming a later year of a yearly event edits the stored event and keeps its first year', async () => {
    const root = {
      id: EVENT_ID, user_id: USER_ID, shared_calendar_id: null, status: 'confirmed', version: 1,
      title: 'Moms bday', all_day: true, is_recurring: true, recurrence_rule: 'FREQ=YEARLY',
      start_time: '2026-11-24T00:00:00.000Z', end_time: '2026-11-25T00:00:00.000Z',
    }
    mockedGetAccessibleEventForUser.mockResolvedValue({ event: root, role: null, canRead: true, canWrite: true })
    const { supabase } = makeSupabase({ updatedEvent: { ...root, title: "Mom's birthday" } })
    const updates: Array<Record<string, unknown>> = []
    const from = supabase.from
    supabase.from = vi.fn((table: string) => {
      const builder = from(table)
      if (table !== 'user_events') return builder
      const update = builder.update
      return { ...builder, update: vi.fn((payload: Record<string, unknown>) => { updates.push(payload); return update(payload) }) }
    })
    mockedCreateClient.mockResolvedValue(supabase)

    // What the iPhone editor sends for the 2027 occurrence after a title fix.
    const res = await PATCH(makeRequest({
      id: `${EVENT_ID}:2027-11-24`,
      title: "Mom's birthday",
      start_time: '2027-11-24T00:00:00.000Z',
      end_time: '2027-11-25T00:00:00.000Z',
    }))

    expect(res.status).toBe(200)
    expect(mockedGetAccessibleEventForUser).toHaveBeenCalledWith(expect.anything(), USER_ID, EVENT_ID)
    expect(updates.length).toBeGreaterThan(0)
    for (const payload of updates) {
      if ('start_time' in payload) expect(payload.start_time).toBe(root.start_time)
      if ('end_time' in payload) expect(payload.end_time).toBe(root.end_time)
    }
    expect(updates.some((payload) => payload.title === "Mom's birthday")).toBe(true)
  })

  // TC-META-03
  it('TC-META-03a: PATCH updates location successfully', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, title: 'Meeting', location: 'Room 101', user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, location: 'Room 101' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.location).toBe('Room 101')
  })

  it('TC-META-03b: PATCH updates description', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, description: 'Bring slides', user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, description: 'Bring slides' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.description).toBe('Bring slides')
  })

  it('TC-META-03c: PATCH updates reminder_schedule', async () => {
    const reminder = [{ offset_minutes: 30 }]
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, reminder_schedule: reminder, user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, reminder_schedule: reminder }))
    expect(res.status).toBe(200)
  })

  it('TC-META-03d: PATCH updates recurrence_rule', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO', user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, recurrence_rule: 'FREQ=WEEKLY;BYDAY=MO' }))
    expect(res.status).toBe(200)
  })

  // TC-META-05
  it('TC-META-05a: PATCH updates color with valid hex', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, color: '#ef4444', user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, color: '#ef4444' }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.color).toBe('#ef4444')
  })

  it('TC-META-05b: PATCH updates tags array', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, tags: ['school', 'urgent'], user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, tags: ['school', 'urgent'] }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.tags).toEqual(['school', 'urgent'])
  })

  it('TC-META-05c: PATCH updates both color and tags together', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, color: '#a855f7', tags: ['urgent'], user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, color: '#a855f7', tags: ['urgent'] }))
    expect(res.status).toBe(200)
  })

  it('TC-META-INVALID: PATCH returns 400 for invalid color format', async () => {
    const { supabase } = makeSupabase({})
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, color: 'not-a-color' }))
    expect(res.status).toBe(400)
  })

  it('TC-META-INVALID: PATCH returns 400 for non-UUID id', async () => {
    const { supabase } = makeSupabase({})
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: 'not-a-uuid', location: 'Room 1' }))
    expect(res.status).toBe(400)
  })

  it('TC-META-EMPTY: PATCH returns 400 when no updatable fields provided', async () => {
    const { supabase } = makeSupabase({})
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID }))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toMatch(/No fields/)
  })

  it('TC-META-ERR-404: returns 404 when update layer reports missing row (PGRST116)', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: null,
      updateError: 'Row not found',
      updateErrorCode: 'PGRST116',
    })
    mockedCreateClient.mockResolvedValue(supabase)
    const res = await PATCH(makeRequest({ id: EVENT_ID, location: 'Nowhere' }))
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error).toMatch(/Event not found/)
  })

  it('TC-META-AUDIT: successful PATCH writes audit event', async () => {
    const { supabase, auditInsert } = makeSupabase({
      updatedEvent: { id: EVENT_ID, location: 'Lib', user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    await PATCH(makeRequest({ id: EVENT_ID, location: 'Lib' }))
    expect(auditInsert).toHaveBeenCalledOnce()
    const payload = auditInsert.mock.calls[0][0]
    expect(payload.user_id).toBe(USER_ID)
    expect(payload.event_type).toBe('EVENT_METADATA_UPDATED')
  })

  // TC-META-06: agent-produced update with color/tags reaches API correctly
  it('TC-META-06: color and tags from agent update intent are accepted by PATCH', async () => {
    const { supabase } = makeSupabase({
      updatedEvent: { id: EVENT_ID, color: '#ef4444', tags: ['urgent'], user_id: USER_ID },
    })
    mockedCreateClient.mockResolvedValue(supabase)
    // Simulates what the agent would produce for "mark this urgent in red"
    const res = await PATCH(makeRequest({
      id: EVENT_ID,
      color: '#ef4444',
      tags: ['urgent'],
    }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.data.color).toBe('#ef4444')
    expect(body.data.tags).toEqual(['urgent'])
  })

  it('TC-META-SHARED-01: viewer cannot update a shared calendar event', async () => {
    const { supabase, auditInsert } = makeSupabase({})
    mockedCreateClient.mockResolvedValue(supabase)
    mockedGetAccessibleEventForUser.mockResolvedValue({
      event: { id: EVENT_ID, user_id: USER_ID, shared_calendar_id: 'shared-1', status: 'confirmed' },
      role: 'viewer',
      canRead: true,
      canWrite: false,
    })

    const res = await PATCH(makeRequest({ id: EVENT_ID, location: 'Room 101' }))
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBe('SHARED_CALENDAR_WRITE_FORBIDDEN')
    expect(auditInsert).not.toHaveBeenCalled()
  })
})
