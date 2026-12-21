import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET, POST } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/sharedCalendars/access', () => ({
  canWriteToSharedCalendar: vi.fn(),
  getAccessibleEventForUser: vi.fn(),
  listAccessibleSharedCalendars: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { canWriteToSharedCalendar, listAccessibleSharedCalendars } from '@/lib/sharedCalendars/access'

const mockedCreateClient = vi.mocked(createClient)
const mockedCanWriteToSharedCalendar = vi.mocked(canWriteToSharedCalendar)
const mockedListAccessibleSharedCalendars = vi.mocked(listAccessibleSharedCalendars)

const USER_ID = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'
const SHARED_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'

function createSupabaseMock(options?: {
  rows?: Array<Record<string, unknown>>
  insertedEvent?: Record<string, unknown> | null
}) {
  const {
    rows = [],
    insertedEvent = {
      id: 'event-1',
      user_id: USER_ID,
      shared_calendar_id: SHARED_ID,
      title: 'Shared Event',
      start_time: '2026-03-16T14:00:00.000Z',
      end_time: '2026-03-16T15:00:00.000Z',
      status: 'confirmed',
    },
  } = options ?? {}

  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: { id: USER_ID } },
      error: null,
    })),
  }

  const insertedPayloads: Array<Record<string, unknown>> = []
  const linkPayloads: Array<Record<string, unknown>> = []
  const auditInsert = vi.fn(async () => ({ error: null }))

  const from = vi.fn((table: string) => {
    if (table === 'user_events') {
      const selectChain: Record<string, unknown> = {}
      selectChain.neq = vi.fn(() => selectChain)
      selectChain.order = vi.fn(async () => ({ data: rows, error: null }))
      selectChain.gte = vi.fn(() => selectChain)
      selectChain.lt = vi.fn(() => selectChain)
      selectChain.lte = vi.fn(() => selectChain)

      return {
        select: vi.fn(() => selectChain),
        insert: vi.fn((payload: Record<string, unknown>) => {
          insertedPayloads.push(payload)
          return {
            select: vi.fn(() => ({
              single: vi.fn(async () => ({ data: insertedEvent, error: null })),
            })),
          }
        }),
      }
    }

    if (table === 'audit_events') {
      return {
        insert: auditInsert,
      }
    }

    if (table === 'shared_calendar_events') {
      return {
        insert: vi.fn(async (rows: Array<Record<string, unknown>>) => {
          linkPayloads.push(...rows)
          return { error: null }
        }),
      }
    }

    return {}
  })

  return {
    supabase: { auth, from } as any,
    insertedPayloads,
    linkPayloads,
    auditInsert,
  }
}

describe('shared calendar event routes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedCanWriteToSharedCalendar.mockResolvedValue({ allowed: true, role: 'editor' })
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: SHARED_ID, name: 'Team Calendar', color: '#f97316', description: null, role: 'editor' },
    ])
  })

  it('POST /api/events rejects viewer writes to shared calendars', async () => {
    const { supabase, insertedPayloads } = createSupabaseMock()
    mockedCreateClient.mockResolvedValue(supabase)
    mockedCanWriteToSharedCalendar.mockResolvedValue({ allowed: false, role: 'viewer' })

    const res = await POST(new Request('http://localhost/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Shared Event',
        start_time: '2026-03-16T14:00:00.000Z',
        end_time: '2026-03-16T15:00:00.000Z',
        shared_calendar_id: SHARED_ID,
      }),
    }))

    expect(res.status).toBe(403)
    expect(insertedPayloads).toHaveLength(0)
  })

  it('POST /api/events refuses an extra shared calendar the caller can only view, before creating anything', async () => {
    const VIEW_ONLY_ID = '6f1c2b8e-3d4a-4b5c-9e6f-7a8b9c0d1e2f'
    const { supabase, insertedPayloads, linkPayloads } = createSupabaseMock()
    mockedCreateClient.mockResolvedValue(supabase)
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: SHARED_ID, name: 'Team Calendar', color: null, description: null, role: 'editor' },
      { id: VIEW_ONLY_ID, name: 'Family', color: null, description: null, role: 'viewer' },
    ])

    const res = await POST(new Request('http://localhost/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Shared Event',
        start_time: '2026-03-16T14:00:00.000Z',
        end_time: '2026-03-16T15:00:00.000Z',
        shared_calendar_id: SHARED_ID,
        shared_calendar_ids: [VIEW_ONLY_ID],
      }),
    }))

    expect(res.status).toBe(403)
    expect(insertedPayloads).toHaveLength(0)
    expect(linkPayloads).toHaveLength(0)
  })

  it('POST /api/events links writable extra shared calendars once, never the home calendar', async () => {
    const SECOND_ID = '6f1c2b8e-3d4a-4b5c-9e6f-7a8b9c0d1e2f'
    const { supabase, insertedPayloads, linkPayloads } = createSupabaseMock()
    mockedCreateClient.mockResolvedValue(supabase)
    mockedListAccessibleSharedCalendars.mockResolvedValue([
      { id: SHARED_ID, name: 'Team Calendar', color: null, description: null, role: 'editor' },
      { id: SECOND_ID, name: 'Project', color: null, description: null, role: 'owner' },
    ])

    const res = await POST(new Request('http://localhost/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Shared Event',
        start_time: '2026-03-16T14:00:00.000Z',
        end_time: '2026-03-16T15:00:00.000Z',
        shared_calendar_id: SHARED_ID,
        shared_calendar_ids: [SECOND_ID, SHARED_ID, SECOND_ID],
      }),
    }))
    const body = await res.json()

    expect(res.status).toBe(200)
    expect(insertedPayloads).toHaveLength(1)
    expect(linkPayloads).toEqual([{ calendar_id: SECOND_ID, event_id: 'event-1', created_by: USER_ID }])
    expect(body.sharedCalendarError).toBeUndefined()
  })

  it('POST /api/events persists shared_calendar_id for writable shared calendars', async () => {
    const { supabase, insertedPayloads } = createSupabaseMock()
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await POST(new Request('http://localhost/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Shared Event',
        start_time: '2026-03-16T14:00:00.000Z',
        end_time: '2026-03-16T15:00:00.000Z',
        shared_calendar_id: SHARED_ID,
      }),
    }))

    expect(res.status).toBe(200)
    expect(insertedPayloads[0]?.shared_calendar_id).toBe(SHARED_ID)
  })

  it('POST /api/events rejects conferencing on shared calendars instead of silently dropping the link', async () => {
    const { supabase, insertedPayloads } = createSupabaseMock()
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await POST(new Request('http://localhost/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Shared Meet',
        start_time: '2026-03-16T14:00:00.000Z',
        end_time: '2026-03-16T15:00:00.000Z',
        shared_calendar_id: SHARED_ID,
        addMeet: true,
      }),
    }))

    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toMatchObject({
      code: 'SHARED_CALENDAR_CONFERENCING_UNAVAILABLE',
    })
    expect(insertedPayloads).toHaveLength(0)
  })

  it('GET /api/events filters personal and shared calendars by the requested visibility set', async () => {
    const { supabase } = createSupabaseMock({
      rows: [
        { id: 'personal-1', title: 'Personal', shared_calendar_id: null, status: 'confirmed' },
        { id: 'shared-1', title: 'Team Event', shared_calendar_id: SHARED_ID, status: 'confirmed' },
        { id: 'other-shared', title: 'Other Shared', shared_calendar_id: '11111111-1111-4111-8111-111111111111', status: 'confirmed' },
      ],
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await GET(new Request(`http://localhost/api/events?include_personal=0&sharedCalendarIds[]=${SHARED_ID}`))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body).toHaveLength(1)
    expect(body[0].id).toBe('shared-1')
  })
})
