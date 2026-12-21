import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'

vi.mock('@/lib/notifications/reminderQueue', () => ({
  syncEventReminderQueue: vi.fn(async () => ({ created: 0, cancelled_only: true, reason: 'no_schedule' })),
}))

import { commitEvent } from './commitEvent'
import { syncEventReminderQueue } from '@/lib/notifications/reminderQueue'

const SAMPLE_PAYLOAD = {
  userId: 'user-1',
  title: 'Team Meeting',
  start_time: '2026-03-10T14:00:00.000Z',
  end_time: '2026-03-10T15:00:00.000Z',
  description: null,
  location: null,
  source: 'ai',
}

const CREATED_EVENT = {
  id: 'ue-1',
  title: 'Team Meeting',
  description: null,
  location: null,
  start_time: '2026-03-10T14:00:00.000Z',
  end_time: '2026-03-10T15:00:00.000Z',
  status: 'confirmed',
}

function createSupabaseMock(options: {
  conflictRows?: Array<{ id: string }>
  conflictError?: string | null
  insertedEvent?: typeof CREATED_EVENT | null
  insertError?: { message: string; code?: string } | null
  auditError?: string | null
  settingsRow?: Record<string, unknown> | null
}) {
  const {
    conflictRows = [],
    conflictError = null,
    insertedEvent = CREATED_EVENT,
    insertError = null,
    auditError = null,
    settingsRow = null,
  } = options

  const auditInsert = vi.fn(async () => ({
    error: auditError ? { message: auditError } : null,
  }))
  const eventInsert = vi.fn(() => ({
    select: vi.fn(() => ({
      single: vi.fn(async () => ({
        data: insertError ? null : insertedEvent,
        error: insertError ?? null,
      })),
    })),
  }))

  const from = vi.fn((table: string) => {
    if (table === 'user_events') {
      // Single builder handles both conflict-check (thenable) and INSERT paths.
      // Conflict check: .select().eq().in().lt().gt() → awaited via thenable
      // INSERT:          .insert().select().single()
      const b: any = {
        select: vi.fn(() => b),
        eq: vi.fn(() => b),
        in: vi.fn(() => b),
        or: vi.fn(() => b),
        lt: vi.fn(() => b),
        gt: vi.fn(() => b),
        then: (resolve: (v: any) => void) =>
          Promise.resolve({
            data: conflictError ? null : conflictRows,
            error: conflictError ? { message: conflictError } : null,
          }).then(resolve),
        insert: eventInsert,
      }
      return b
    }

    if (table === 'audit_events') {
      return { insert: auditInsert }
    }

    if (table === 'user_settings') {
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({ data: settingsRow, error: null })),
          })),
        })),
      }
    }

    return {}
  })

  return {
    supabase: { from } as unknown as SupabaseClient<Database>,
    fromSpy: from,
    auditInsert,
    eventInsert,
  }
}

describe('commitEvent', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('TC-CE-01: no conflicts, clean insert → success with eventId and null auditError', async () => {
    const { supabase } = createSupabaseMock({
      conflictRows: [],
      insertedEvent: CREATED_EVENT,
    })

    const result = await commitEvent(supabase, SAMPLE_PAYLOAD)

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.eventId).toBe('ue-1')
      expect(result.event.title).toBe('Team Meeting')
      expect(result.auditError).toBeNull()
    }
  })

  it('TC-CE-02: overlap detected → conflict:true with conflicts array', async () => {
    const { supabase } = createSupabaseMock({
      conflictRows: [{ id: 'existing-1' }],
    })

    const result = await commitEvent(supabase, SAMPLE_PAYLOAD)

    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.conflict).toBe(true)
    }
  })

  it('TC-CE-03: force:true skips conflict check and inserts successfully', async () => {
    const { supabase, fromSpy } = createSupabaseMock({
      conflictRows: [{ id: 'existing-1' }], // would conflict if checked
      insertedEvent: CREATED_EVENT,
    })

    const result = await commitEvent(supabase, { ...SAMPLE_PAYLOAD, force: true })

    expect(result.success).toBe(true)
    // With force=true, user_events is called ONCE (INSERT only), not twice (conflict + INSERT)
    const userEventsCalls = fromSpy.mock.calls.filter(([t]) => t === 'user_events')
    expect(userEventsCalls).toHaveLength(1)
  })

  it('TC-CE-03B: an all_day event skips the clock-time conflict check (birthdays never self-conflict)', async () => {
    const { supabase, fromSpy } = createSupabaseMock({
      conflictRows: [{ id: 'existing-1' }], // a timed event that day must not block it
      insertedEvent: CREATED_EVENT,
    })

    const result = await commitEvent(supabase, { ...SAMPLE_PAYLOAD, all_day: true })

    expect(result.success).toBe(true)
    const userEventsCalls = fromSpy.mock.calls.filter(([t]) => t === 'user_events')
    expect(userEventsCalls).toHaveLength(1)
  })

  it('checks shared assistant creates at commit and permits a verified retry', async () => {
    const { supabase, eventInsert } = createSupabaseMock({ conflictRows: [{ id: 'teammate' }] })
    const payload = { ...SAMPLE_PAYLOAD, sharedCalendarId: 'team', checkSharedConflicts: true }
    expect(await commitEvent(supabase, payload)).toMatchObject({ success: false, conflict: true })
    expect(eventInsert).not.toHaveBeenCalled()
    expect((await commitEvent(supabase, { ...payload, force: true })).success).toBe(true)
  })

  it('TC-CE-03C: a shared event skips Personal conflict checks and persists exactly one shared destination', async () => {
    const { supabase, fromSpy, eventInsert } = createSupabaseMock({
      conflictRows: [{ id: 'personal-conflict' }],
      insertedEvent: CREATED_EVENT,
    })

    const result = await commitEvent(supabase, {
      ...SAMPLE_PAYLOAD,
      sharedCalendarId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    })

    expect(result.success).toBe(true)
    const userEventsCalls = fromSpy.mock.calls.filter(([table]) => table === 'user_events')
    expect(userEventsCalls).toHaveLength(1)
    expect(eventInsert).toHaveBeenCalledWith(expect.objectContaining({
      user_id: 'user-1',
      shared_calendar_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    }))
  })

  it('TC-CE-04: INSERT returns DB error → success:false with error string', async () => {
    const { supabase } = createSupabaseMock({
      conflictRows: [],
      insertError: { message: 'connection timeout' },
    })

    const result = await commitEvent(supabase, SAMPLE_PAYLOAD)

    expect(result.success).toBe(false)
    if (!result.success && !result.conflict) {
      expect(result.error).toContain('connection timeout')
    }
  })

  it('TC-CE-05: audit_event INSERT is called on successful create, and auditError is null on success', async () => {
    const { supabase, auditInsert } = createSupabaseMock({
      conflictRows: [],
      insertedEvent: CREATED_EVENT,
    })

    const result = await commitEvent(supabase, SAMPLE_PAYLOAD)

    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.auditError).toBeNull()
    }
    expect(auditInsert).toHaveBeenCalledOnce()
    expect(auditInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        entity_type: 'user_event',
        entity_id: 'ue-1',
        event_type: 'confirm',
        actor_type: 'user',
        actor_id: 'user-1',
      })
    )
  })

  it('TC-CE-06: AI-created events inherit every default reminder time', async () => {
    const { supabase, eventInsert } = createSupabaseMock({
      conflictRows: [],
      insertedEvent: CREATED_EVENT,
      settingsRow: {
        synced_event_reminders: true,
        default_reminder_minutes: [10, 30, 60, 1440],
      },
    })

    const result = await commitEvent(supabase, SAMPLE_PAYLOAD)

    expect(result.success).toBe(true)
    expect(eventInsert).toHaveBeenCalledWith(expect.objectContaining({
      reminder_schedule: [
        { offset_minutes: 10 },
        { offset_minutes: 30 },
        { offset_minutes: 60 },
        { offset_minutes: 1440 },
      ],
    }))
    expect(vi.mocked(syncEventReminderQueue)).toHaveBeenCalledWith(expect.objectContaining({
      event: expect.objectContaining({
        source: 'ai',
        reminder_schedule: [
          { offset_minutes: 10 },
          { offset_minutes: 30 },
          { offset_minutes: 60 },
          { offset_minutes: 1440 },
        ],
      }),
    }))
  })

  it('REPORT-RECURRENCE-01: only the series root owns the command idempotency key', async () => {
    let insertedRows: Array<Record<string, unknown>> = []
    const db = {
      from: vi.fn((table: string) => {
        if (table === 'user_events') {
          const conflictChain: any = {
            select: vi.fn(() => conflictChain),
            eq: vi.fn(() => conflictChain),
            in: vi.fn(() => conflictChain),
            or: vi.fn(() => conflictChain),
            lt: vi.fn(() => conflictChain),
            gt: vi.fn(() => conflictChain),
            then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
            insert: vi.fn((rows: Array<Record<string, unknown>>) => {
              insertedRows = rows
              return {
                select: vi.fn(async () => ({
                  data: rows.map((row) => ({ ...row, version: 1 })),
                  error: null,
                })),
              }
            }),
          }
          return conflictChain
        }
        if (table === 'audit_events') return { insert: vi.fn(async () => ({ error: null })) }
        return {}
      }),
    } as unknown as SupabaseClient<Database>

    const result = await commitEvent(db, {
      ...SAMPLE_PAYLOAD,
      commandId: 'command-1',
      recurrence_rule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,FR;COUNT=2',
      occurrences: [
        { start_time: '2026-08-03T02:00:00.000Z', end_time: '2026-08-03T04:00:00.000Z' },
        { start_time: '2026-08-07T02:00:00.000Z', end_time: '2026-08-07T04:00:00.000Z' },
      ],
    })

    expect(result.success).toBe(true)
    expect(insertedRows).toHaveLength(2)
    expect(insertedRows[0].last_command_id).toBe('command-1')
    expect(insertedRows[1].last_command_id).toBeNull()
  })
})
