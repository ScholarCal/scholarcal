import { beforeEach, describe, expect, it, vi } from 'vitest'

const syncEventReminderQueue = vi.hoisted(() => vi.fn(() => Promise.resolve({})))
vi.mock('@/lib/notifications/reminderQueue', () => ({ syncEventReminderQueue }))

import { executeUpdateEvent, executeCancelEvent } from './executors'

const EXISTING = {
  id: 'ev-1',
  user_id: 'u-1',
  title: 'Stats Quiz',
  // 9:00–10:00 America/New_York on 2026-07-30 (EDT, UTC-4)
  start_time: '2026-07-30T13:00:00.000Z',
  end_time: '2026-07-30T14:00:00.000Z',
  all_day: false,
  timezone: 'America/New_York',
  reminder_schedule: [],
  status: 'confirmed',
}

function createMock(existing: Record<string, unknown> | null = EXISTING) {
  const updates: Record<string, unknown>[] = []
  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'user_settings') {
        return {
          select: () => ({ eq: () => ({ single: () => Promise.resolve({ data: { timezone: 'America/New_York' } }) }) }),
        }
      }
      return {
        select: () => ({
          eq: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: existing, error: null }) }) }),
        }),
        update: (patch: Record<string, unknown>) => {
          updates.push(patch)
          return {
            eq: () => ({
              eq: () => ({
                select: () => ({
                  single: () => Promise.resolve({ data: { ...(existing ?? {}), ...patch }, error: null }),
                }),
              }),
            }),
          }
        },
      }
    }),
  }
  return { supabase, updates }
}

beforeEach(() => syncEventReminderQueue.mockClear())

describe('executeUpdateEvent', () => {
  it('moves an event to a new time in the user\'s timezone', async () => {
    const { supabase, updates } = createMock()
    const res = await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', start_time: '11:00', end_time: '12:00' }, new Map())

    expect(res.status).toBe('completed')
    // 11:00 EDT === 15:00Z
    expect(updates[0].start_time).toBe('2026-07-30T15:00:00.000Z')
    expect(updates[0].end_time).toBe('2026-07-30T16:00:00.000Z')
  })

  it('preserves duration when a start is given without an end', async () => {
    // "move the quiz to 11am" — the 1h event must stay 1h. Reusing the stored
    // 10:00 end against an 11:00 start would end the event before it began.
    const { supabase, updates } = createMock()
    await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', start_time: '11:00' }, new Map())
    expect(updates[0].start_time).toBe('2026-07-30T15:00:00.000Z')
    expect(updates[0].end_time).toBe('2026-07-30T16:00:00.000Z')
  })

  it('preserves duration when only the date moves', async () => {
    const { supabase, updates } = createMock()
    await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', date: '2026-08-03' }, new Map())
    expect(updates[0].start_time).toBe('2026-08-03T13:00:00.000Z')
    expect(updates[0].end_time).toBe('2026-08-03T14:00:00.000Z')
  })

  it('ends on the next day when the new time runs past midnight (AST-077)', async () => {
    const { supabase, updates } = createMock()
    const res = await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', date: '2026-07-31', start_time: '23:30', end_time: '00:30' }, new Map())
    expect(res.status).toBe('completed')
    expect(updates[0].start_time).toBe('2026-08-01T03:30:00.000Z')
    expect(updates[0].end_time).toBe('2026-08-01T04:30:00.000Z')
  })

  it('does not touch the time when only the title changes', async () => {
    const { supabase, updates } = createMock()
    await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', title: 'Stats Quiz (moved)' }, new Map())
    expect(updates[0]).toEqual({ title: 'Stats Quiz (moved)' })
    expect(updates[0].start_time).toBeUndefined()
  })

  it('rejects an update that would end before it starts', async () => {
    const { supabase } = createMock()
    const res = await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', start_time: '12:00', end_time: '11:00' }, new Map())
    expect(res).toMatchObject({ status: 'failed', error: expect.stringMatching(/end after it starts/) })
  })

  it('fails cleanly when the event belongs to someone else', async () => {
    const { supabase } = createMock(null)
    const res = await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', start_time: '11:00' }, new Map())
    expect(res).toMatchObject({ status: 'failed', error: 'Event not found' })
  })

  it('falls back to an id produced by an earlier step', async () => {
    const { supabase } = createMock()
    const prior = new Map([[0, { eventId: 'ev-1' }]])
    const res = await executeUpdateEvent(supabase, 'u-1', { start_time: '11:00' }, prior)
    expect(res.status).toBe('completed')
  })

  it('accepts snake_case event_id from workflow model output', async () => {
    const { supabase } = createMock()
    const res = await executeUpdateEvent(supabase, 'u-1', { event_id: 'ev-1', title: 'Updated title' }, new Map())
    expect(res.status).toBe('completed')
  })

  it('fails when no id can be resolved', async () => {
    const { supabase } = createMock()
    const res = await executeUpdateEvent(supabase, 'u-1', { start_time: '11:00' }, new Map())
    expect(res).toMatchObject({ status: 'failed', error: expect.stringMatching(/Missing event id/) })
  })

  it('resyncs the reminder queue when the time moves', async () => {
    const { supabase } = createMock()
    await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', start_time: '11:00' }, new Map())
    expect(syncEventReminderQueue).toHaveBeenCalledOnce()
  })

  it('survives a reminder resync failure rather than losing the update', async () => {
    syncEventReminderQueue.mockRejectedValueOnce(new Error('queue down'))
    const { supabase } = createMock()
    const res = await executeUpdateEvent(supabase, 'u-1', { id: 'ev-1', start_time: '11:00' }, new Map())
    expect(res.status).toBe('completed')
  })
})

describe('executeCancelEvent', () => {
  it('soft-cancels and drops queued reminders', async () => {
    const { supabase, updates } = createMock()
    const res = await executeCancelEvent(supabase, 'u-1', { id: 'ev-1' }, new Map())
    expect(res.status).toBe('completed')
    expect(updates[0]).toEqual({ status: 'canceled' })
    expect(syncEventReminderQueue).toHaveBeenCalledOnce()
  })

  it('accepts snake_case event_id from workflow model output', async () => {
    const { supabase, updates } = createMock()
    const res = await executeCancelEvent(supabase, 'u-1', { event_id: 'ev-1' }, new Map())
    expect(res.status).toBe('completed')
    expect(updates[0]).toEqual({ status: 'canceled' })
  })

  it('fails when no id can be resolved', async () => {
    const { supabase } = createMock()
    const res = await executeCancelEvent(supabase, 'u-1', {}, new Map())
    expect(res.status).toBe('failed')
  })
})
