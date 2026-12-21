import { beforeEach, describe, expect, it, vi } from 'vitest'

const commitEvent = vi.hoisted(() => vi.fn())
const resolveWritableCalendarDestination = vi.hoisted(() => vi.fn())

vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent }))
vi.mock('@/lib/sharedCalendars/destination', () => ({ resolveWritableCalendarDestination }))

import { executeCreateEvent } from './executors'

function supabaseMock(localBusy: Array<{ start_time: string; end_time: string }> = []) {
  const from = vi.fn((table: string) => {
    if (table === 'user_settings') {
      const chain: any = {}
      chain.select = vi.fn(() => chain)
      chain.eq = vi.fn(() => chain)
      chain.single = vi.fn().mockResolvedValue({ data: { timezone: 'UTC' }, error: null })
      return chain
    }
    if (table === 'user_events') {
      const chain: any = {}
      chain.select = vi.fn(() => chain)
      chain.eq = vi.fn(() => chain)
      chain.in = vi.fn(() => chain)
      chain.lt = vi.fn(() => chain)
      chain.gt = vi.fn(() => chain)
      chain.order = vi.fn().mockResolvedValue({ data: localBusy, error: null })
      return chain
    }
    const chain: any = {}
    chain.select = vi.fn(() => chain)
    chain.eq = vi.fn(() => chain)
    chain.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null })
    return chain
  })
  return { from } as never
}

const baseParams = {
  title: 'Screen repair for Yaniv',
  date: '2026-07-26',
  start_time: '10:30',
  end_time: '12:00',
}

describe('executeCreateEvent conflict handling', () => {
  beforeEach(() => vi.clearAllMocks())

  it('pauses with a suggested alternative instead of failing the workflow on conflict', async () => {
    commitEvent.mockResolvedValueOnce({
      success: false,
      conflict: true,
      conflicts: [{ title: 'Pressure washing for Yaniv', start_time: '2026-07-26T10:30:00.000Z', end_time: '2026-07-26T12:00:00.000Z' }],
    })

    const result = await executeCreateEvent(supabaseMock(), 'user-1', baseParams, new Map())

    expect(result.status).toBe('awaiting_conflict_resolution')
    if (result.status === 'awaiting_conflict_resolution') {
      expect(result.conflict.conflicts).toHaveLength(1)
      expect(result.conflict.conflicts[0].title).toBe('Pressure washing for Yaniv')
      expect(result.conflict.suggestedTime).not.toBeNull()
      expect(result.conflict.suggestedTime?.start).toBe('2026-07-26T12:00:00.000Z')
    }
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ force: false }))
  })

  it('does not fail the whole workflow — a subsequent force retry can still complete', async () => {
    commitEvent.mockResolvedValueOnce({
      success: true,
      eventId: 'event-1',
      event: { id: 'event-1', title: baseParams.title, start_time: '2026-07-26T10:30:00.000Z', end_time: '2026-07-26T12:00:00.000Z' },
    })

    const result = await executeCreateEvent(supabaseMock(), 'user-1', { ...baseParams, force: true }, new Map())

    expect(result.status).toBe('completed')
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ force: true }))
  })

  it('uses override_start_iso/override_end_iso verbatim when resuming with the suggested time', async () => {
    commitEvent.mockResolvedValueOnce({
      success: true,
      eventId: 'event-2',
      event: { id: 'event-2', title: baseParams.title, start_time: '2026-07-26T12:00:00.000Z', end_time: '2026-07-26T13:30:00.000Z' },
    })

    const result = await executeCreateEvent(supabaseMock(), 'user-1', {
      ...baseParams,
      override_start_iso: '2026-07-26T12:00:00.000Z',
      override_end_iso: '2026-07-26T13:30:00.000Z',
    }, new Map())

    expect(result.status).toBe('completed')
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      start_time: '2026-07-26T12:00:00.000Z',
      end_time: '2026-07-26T13:30:00.000Z',
    }))
  })

  it('AST-060 writes one cross-year block with an exclusive January end', async () => {
    commitEvent.mockResolvedValueOnce({ success: true, eventId: 'block', event: { id: 'block' } })
    await executeCreateEvent(supabaseMock(), 'owner', {
      title: 'Break', date: '2031-12-21', end_date: '2032-01-20', all_day: true,
    }, new Map())
    expect(commitEvent).toHaveBeenCalledTimes(1)
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      all_day: true, start_time: '2031-12-21T00:00:00.000Z', end_time: '2032-01-21T00:00:00.000Z',
    }))
  })

  it('stores an all-day workflow trip with an exclusive end after the inclusive final day', async () => {
    commitEvent.mockResolvedValueOnce({
      success: true,
      eventId: 'trip-1',
      event: {
        id: 'trip-1',
        title: 'Jamaica Trip',
        start_time: '2026-07-21T00:00:00.000Z',
        end_time: '2026-08-21T00:00:00.000Z',
      },
    })

    const result = await executeCreateEvent(supabaseMock(), 'user-1', {
      title: 'Jamaica Trip',
      date: '2026-07-21',
      end_date: '2026-08-20',
      all_day: true,
      reminder_local_times: ['09:00'],
    }, new Map())

    expect(result.status).toBe('completed')
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      all_day: true,
      start_time: '2026-07-21T00:00:00.000Z',
      end_time: '2026-08-21T00:00:00.000Z',
      reminder_schedule: [{ local_time: '09:00', day_relation: 'event_day', timezone: 'UTC' }],
    }))
  })

  it('validates and forwards an explicit workflow shared-calendar destination', async () => {
    const sharedId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    resolveWritableCalendarDestination.mockResolvedValueOnce({
      ok: true,
      destination: {
        kind: 'shared', id: sharedId, name: 'Hanna and Ethan', sharedCalendarId: sharedId, role: 'owner',
      },
    })
    commitEvent.mockResolvedValueOnce({
      success: true,
      eventId: 'event-shared',
      event: { id: 'event-shared', title: baseParams.title },
    })

    const result = await executeCreateEvent(supabaseMock(), 'user-1', {
      ...baseParams,
      shared_calendar_id: sharedId,
    }, new Map())

    expect(result).toMatchObject({
      status: 'completed',
      result: { scholarcalCalendar: { id: sharedId, kind: 'shared' } },
    })
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      sharedCalendarId: sharedId,
    }))
  })
})

describe('executeCreateEvent recurrence pass-through', () => {
  // Regression coverage for a live production bug: a workflow step with a
  // recurrence_rule committed as a single one-off event because this
  // function never forwarded recurrence_rule (or the occurrences commitEvent
  // needs to actually materialize more than one row) to commitEvent at all.
  beforeEach(() => vi.clearAllMocks())

  it('expands recurrence_rule into occurrences and forwards both to commitEvent', async () => {
    commitEvent.mockResolvedValueOnce({
      success: true,
      eventId: 'event-3',
      event: { id: 'event-3', title: 'Bible Reading', start_time: '2026-07-26T07:00:00.000Z', end_time: '2026-07-26T08:00:00.000Z' },
    })

    const result = await executeCreateEvent(supabaseMock(), 'user-1', {
      title: 'Bible Reading',
      date: '2026-07-26',
      start_time: '07:00',
      end_time: '08:00',
      recurrence_rule: 'FREQ=DAILY;COUNT=5',
    }, new Map())

    expect(result.status).toBe('completed')
    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      recurrence_rule: 'FREQ=DAILY;COUNT=5',
    }))
    const call = commitEvent.mock.calls[0][1] as { occurrences?: Array<{ start_time: string; end_time: string }> }
    expect(call.occurrences).toHaveLength(5)
    expect(call.occurrences?.[0]).toEqual({ start_time: '2026-07-26T07:00:00.000Z', end_time: '2026-07-26T08:00:00.000Z' })
    expect(call.occurrences?.[4]).toEqual({ start_time: '2026-07-30T07:00:00.000Z', end_time: '2026-07-30T08:00:00.000Z' })
  })

  it('does not regress the one-off case: no recurrence_rule means no occurrences', async () => {
    commitEvent.mockResolvedValueOnce({
      success: true,
      eventId: 'event-4',
      event: { id: 'event-4', title: baseParams.title, start_time: '2026-07-26T10:30:00.000Z', end_time: '2026-07-26T12:00:00.000Z' },
    })

    await executeCreateEvent(supabaseMock(), 'user-1', baseParams, new Map())

    expect(commitEvent).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      recurrence_rule: null,
      occurrences: undefined,
    }))
  })
})
