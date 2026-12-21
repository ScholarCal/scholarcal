import { beforeEach, describe, expect, it, vi } from 'vitest'

const commitEvent = vi.hoisted(() => vi.fn())
const resolveWritableCalendarDestination = vi.hoisted(() => vi.fn())

vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent }))
vi.mock('@/lib/sharedCalendars/destination', () => ({ resolveWritableCalendarDestination }))

import { executeCreateEvent } from './executors'

function supabaseMock() {
  const from = vi.fn(() => {
    const chain: any = {}
    chain.select = vi.fn(() => chain)
    chain.eq = vi.fn(() => chain)
    chain.single = vi.fn().mockResolvedValue({ data: { timezone: 'UTC' }, error: null })
    chain.maybeSingle = vi.fn().mockResolvedValue({ data: { timezone: 'UTC' }, error: null })
    return chain
  })
  return { from } as never
}

const baseParams = {
  title: 'Textbook Catch-Up',
  date: '2026-09-25',
  start_time: '13:30',
  end_time: '14:30',
}

function committedSchedule() {
  return commitEvent.mock.calls[0][1].reminder_schedule
}

describe('executeCreateEvent reminder defaults (REM-012)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    commitEvent.mockResolvedValue({
      success: true,
      eventId: 'event-1',
      event: { id: 'event-1', title: baseParams.title, start_time: '2026-09-25T13:30:00.000Z', end_time: '2026-09-25T14:30:00.000Z' },
    })
  })

  it('leaves the schedule unset when the step names no reminder, so commitEvent applies the account default', async () => {
    // Regression: the step passed [] and every workflow-created event was stored with "never remind".
    await executeCreateEvent(supabaseMock(), 'user-1', baseParams, new Map())
    expect(committedSchedule()).toBeUndefined()

    commitEvent.mockClear()
    await executeCreateEvent(supabaseMock(), 'user-1', { ...baseParams, reminder_minutes: [], reminder_local_times: [] }, new Map())
    expect(committedSchedule()).toBeUndefined()
  })

  it('keeps explicit reminder times', async () => {
    await executeCreateEvent(supabaseMock(), 'user-1', { ...baseParams, reminder_minutes: [30] }, new Map())
    expect(committedSchedule()).toEqual([{ offset_minutes: 30 }])
  })

  it('stores an empty schedule only for an explicit "no reminder"', async () => {
    await executeCreateEvent(supabaseMock(), 'user-1', { ...baseParams, reminder_mode: 'none' }, new Map())
    expect(committedSchedule()).toEqual([])
  })
})
