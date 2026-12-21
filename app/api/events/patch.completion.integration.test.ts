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

const EVENT_ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479'
const USER_ID  = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'

function makeRequest(body: unknown) {
  return new Request('http://localhost/api/events', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function makeSupabase() {
  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: { id: USER_ID } },
      error: null,
    })),
  }

  const updatePayloads: Array<Record<string, unknown>> = []
  const auditPayloads: Array<Record<string, unknown>> = []

  const updateBuilder: Record<string, unknown> = {}
  updateBuilder.eq = vi.fn(() => updateBuilder)
  updateBuilder.select = vi.fn(() => updateBuilder)
  updateBuilder.single = vi.fn(async () => ({
    data: { id: EVENT_ID, user_id: USER_ID },
    error: null,
  }))
  updateBuilder.maybeSingle = vi.fn(async () => ({
    data: { id: EVENT_ID, user_id: USER_ID },
    error: null,
  }))

  const from = vi.fn((table: string) => {
    if (table === 'user_events') {
      return {
        update: vi.fn((payload: Record<string, unknown>) => {
          updatePayloads.push(payload)
          return updateBuilder
        }),
      }
    }
    if (table === 'audit_events') {
      return {
        insert: vi.fn(async (payload: Record<string, unknown>) => {
          auditPayloads.push(payload)
          return { error: null }
        }),
      }
    }
    return {}
  })

  return {
    supabase: { auth, from } as any,
    updatePayloads,
    auditPayloads,
  }
}

describe('PATCH /api/events completion toggle', () => {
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

  it('SCUX-04a: completed=true maps to status=completed and writes EVENT_COMPLETED audit', async () => {
    const { supabase, updatePayloads, auditPayloads } = makeSupabase()
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await PATCH(makeRequest({ id: EVENT_ID, completed: true }))
    expect(res.status).toBe(200)
    expect(updatePayloads[0]?.status).toBe('completed')
    expect(auditPayloads[0]?.event_type).toBe('EVENT_COMPLETED')
  })

  it('SCUX-04b: completed=false maps to status=scheduled and writes EVENT_REOPENED audit', async () => {
    const { supabase, updatePayloads, auditPayloads } = makeSupabase()
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await PATCH(makeRequest({ id: EVENT_ID, completed: false }))
    expect(res.status).toBe(200)
    expect(updatePayloads[0]?.status).toBe('scheduled')
    expect(auditPayloads[0]?.event_type).toBe('EVENT_REOPENED')
  })
})
