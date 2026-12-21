import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DELETE } from './route'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}))

vi.mock('@/lib/sharedCalendars/access', () => ({
  canWriteToSharedCalendar: vi.fn(),
  getAccessibleEventForUser: vi.fn(),
  listAccessibleSharedCalendars: vi.fn(),
}))

vi.mock('@/lib/notifications/reminderQueue', () => ({
  syncEventReminderQueue: vi.fn(async () => ({
    created: 0,
    cancelled: 1,
    cancelled_only: true,
    reason: 'inactive_event',
  })),
}))

import { createClient } from '@/lib/supabase/server'
import { getAccessibleEventForUser, canWriteToSharedCalendar } from '@/lib/sharedCalendars/access'
import { syncEventReminderQueue } from '@/lib/notifications/reminderQueue'

const mockedCreateClient = vi.mocked(createClient)
const mockedGetAccessibleEventForUser = vi.mocked(getAccessibleEventForUser)
const mockedCanWriteToSharedCalendar = vi.mocked(canWriteToSharedCalendar)
const mockedSyncEventReminderQueue = vi.mocked(syncEventReminderQueue)

function createEventsSupabaseMock(options: {
  sessionUserId?: string | null
  cancelResult?: any | null
  cancelError?: string | { message?: string; code?: string } | null
  cancelResultWithError?: boolean
  existingCanceledEvent?: any | null
  existingCanceledError?: string | null
}) {
  const {
    sessionUserId = 'user-1',
    cancelResult = {
      id: 'event-1',
      user_id: 'user-1',
      status: 'canceled',
    },
    cancelError = null,
    cancelResultWithError = false,
    existingCanceledEvent = null,
    existingCanceledError = null,
  } = options

  const auth = {
    getUser: vi.fn(async () => ({
      data: { user: sessionUserId ? { id: sessionUserId } : null },
      error: null,
    })),
  }

  const auditInsert = vi.fn(async () => ({ error: null }))
  const neqSpy = vi.fn()

  const from = vi.fn((table: string) => {
    if (table === 'user_events') {
      const updateChain: any = {}
      updateChain.eq = vi.fn(() => updateChain)
      updateChain.neq = vi.fn((column: string, value: unknown) => {
        neqSpy(column, value)
        return updateChain
      })
      updateChain.select = vi.fn(() => ({
        single: vi.fn(async () => ({
          data: cancelError && !cancelResultWithError ? null : cancelResult,
          error: cancelError
            ? (typeof cancelError === 'string' ? { message: cancelError } : cancelError)
            : null,
        })),
      }))

      const selectBuilder: any = {
        eq: vi.fn(() => selectBuilder),
        maybeSingle: vi.fn(async () => ({
          data: existingCanceledError ? null : existingCanceledEvent,
          error: existingCanceledError ? { message: existingCanceledError } : null,
        })),
      }

      return {
        update: vi.fn(() => updateChain),
        select: vi.fn(() => selectBuilder),
      }
    }

    if (table === 'audit_events') {
      return { insert: auditInsert }
    }

    return {}
  })

  return {
    supabase: { auth, from } as any,
    auditInsert,
    neqSpy,
  }
}

describe('DELETE /api/events', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockedGetAccessibleEventForUser.mockResolvedValue({
      event: { id: 'event-1', user_id: 'user-1', shared_calendar_id: null, status: 'confirmed' },
      role: null,
      canRead: true,
      canWrite: true,
    })
    mockedCanWriteToSharedCalendar.mockResolvedValue({ allowed: true, role: 'editor' })
  })

  it('TC-EV-DEL-01: returns 400 when id is missing', async () => {
    const { supabase } = createEventsSupabaseMock({})
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events', { method: 'DELETE' }))
    expect(res.status).toBe(400)
  })

  it('TC-EV-DEL-02: returns 404 when cancel update fails', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({ cancelError: 'not found' })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=missing', { method: 'DELETE' }))
    expect(res.status).toBe(404)
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-03: successful cancel writes audit event and returns canceled payload', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({})
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(body.reminder_queue.cancelled).toBe(1)
    expect(mockedSyncEventReminderQueue).toHaveBeenCalledWith(expect.objectContaining({
      event: expect.objectContaining({ id: 'event-1', status: 'canceled' }),
    }))
    expect(auditInsert).toHaveBeenCalledTimes(1)
  })

  it('TC-EV-DEL-04: cancellation update excludes already-canceled rows (idempotent cancellation safety)', async () => {
    const { supabase, neqSpy } = createEventsSupabaseMock({})
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)
    expect(neqSpy).toHaveBeenCalledWith('status', 'canceled')
  })

  it('TC-EV-DEL-05: returns 401 when no active session and makes no DB calls', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({ sessionUserId: null })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(401)
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-06: already-canceled event returns idempotent 200 and skips duplicate audit write', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      existingCanceledEvent: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(body.idempotent).toBe(true)
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-07: returns 500 when idempotent canceled-row lookup fails after no-op update', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      existingCanceledError: 'read timeout',
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(500)

    const body = await res.json()
    expect(body.error).toBe('Failed to cancel event')
    expect(body.details).toContain('read timeout')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-08: zero-row update error falls back to canceled-row lookup for idempotent 200', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      cancelError: 'JSON object requested, multiple (or no) rows returned',
      existingCanceledEvent: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.idempotent).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-09: zero-row update with only PGRST116 code still uses idempotent canceled-row lookup', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      cancelError: { code: 'PGRST116' },
      existingCanceledEvent: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.idempotent).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-10: zero-row update with "0 rows" wording still falls back to idempotent canceled-row lookup', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      cancelError: 'The result contains 0 rows',
      existingCanceledEvent: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.idempotent).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-11: zero-row update with singular "0 row" wording still falls back to idempotent canceled-row lookup', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      cancelError: 'The result contains 0 row',
      existingCanceledEvent: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.idempotent).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-12: lowercase pgrst116 update code still triggers idempotent canceled-row lookup', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      cancelError: { code: 'pgrst116' },
      existingCanceledEvent: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.idempotent).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-13: whitespace-padded PGRST116 update code still triggers idempotent canceled-row lookup', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      cancelError: { code: ' pgrst116 ' },
      existingCanceledEvent: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.idempotent).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-14: returns 200 when cancel update yields event payload even if warning error is present (conflict-safe cancellation)', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelError: { message: 'statement timeout warning', code: '57014' },
      cancelResultWithError: true,
      cancelResult: {
        id: 'event-1',
        user_id: 'user-1',
        status: 'canceled',
      },
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.success).toBe(true)
    expect(body.data.status).toBe('canceled')
    expect(auditInsert).toHaveBeenCalledTimes(1)
  })

  it('TC-EV-DEL-15: PGRST116 no-row update with event not found as canceled returns 404 (event truly absent)', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({
      cancelResult: null,
      cancelError: { code: 'PGRST116' },
      existingCanceledEvent: null,
    })
    mockedCreateClient.mockResolvedValue(supabase)

    const res = await DELETE(new Request('http://localhost/api/events?id=event-ghost', { method: 'DELETE' }))
    expect(res.status).toBe(404)

    const body = await res.json()
    expect(body.error).toContain('not found')
    expect(auditInsert).not.toHaveBeenCalled()
  })

  it('TC-EV-DEL-SHARED-01: viewer cannot cancel a shared calendar event', async () => {
    const { supabase, auditInsert } = createEventsSupabaseMock({})
    mockedCreateClient.mockResolvedValue(supabase)
    mockedGetAccessibleEventForUser.mockResolvedValue({
      event: { id: 'event-1', user_id: 'owner-1', shared_calendar_id: 'shared-1', status: 'confirmed' },
      role: 'viewer',
      canRead: true,
      canWrite: false,
    })

    const res = await DELETE(new Request('http://localhost/api/events?id=event-1', { method: 'DELETE' }))
    expect(res.status).toBe(403)

    const body = await res.json()
    expect(body.code).toBe('SHARED_CALENDAR_WRITE_FORBIDDEN')
    expect(auditInsert).not.toHaveBeenCalled()
  })
})
