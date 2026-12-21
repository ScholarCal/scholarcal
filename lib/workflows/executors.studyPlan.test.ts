import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type CommitArgs = { title: string; start_time: string; end_time: string }
const commitEvent = vi.hoisted(() =>
  vi.fn((_db: unknown, _payload: CommitArgs) =>
    Promise.resolve({ success: true, eventId: 'ev-new' as string | undefined, error: undefined as string | undefined })))
vi.mock('@/lib/scheduling/commitEvent', () => ({ commitEvent }))

const loadSchedulingPreferences = vi.hoisted(() =>
  vi.fn(() => Promise.resolve({
    bufferMinutes: 15, dayStartHour: 9, dayEndHour: 21, maxDailyScheduledHours: 8,
  })))
vi.mock('@/lib/scheduling/schedulingPreferences', () => ({ loadSchedulingPreferences }))

import { executeStudyPlan } from './executors'

function createMock(existingEvents: Array<{ start_time: string; end_time: string }> = []) {
  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'user_settings') {
        return { select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: { timezone: 'America/New_York' } }) }) }) }
      }
      // user_events / external_events share the same chain shape here.
      const chain: any = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        gte: () => chain,
        lte: () => Promise.resolve({ data: table === 'user_events' ? existingEvents : [] }),
      }
      return chain
    }),
  }
  return supabase
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-07-25T12:00:00Z'))
  commitEvent.mockClear()
  commitEvent.mockResolvedValue({ success: true, eventId: 'ev-new', error: undefined })
})

afterEach(() => vi.useRealTimers())

describe('executeStudyPlan', () => {
  const OK = { subject: 'CEN Homework', due_date_iso: '2026-08-02', estimated_hours: 6.5 }

  it('splits hours into multiple sessions rather than one giant block', async () => {
    // "i need 6-7 hours for my CEN homework" must not become a single 6.5h event.
    const res = await executeStudyPlan(createMock(), 'u-1', OK)
    expect(res.status).toBe('completed')
    expect(commitEvent.mock.calls.length).toBeGreaterThan(1)

    for (const [, arg] of commitEvent.mock.calls) {
      const hours = (new Date(arg.end_time).getTime() - new Date(arg.start_time).getTime()) / 3_600_000
      expect(hours).toBeLessThanOrEqual(4)
    }
  })

  it('names sessions after the subject, never a sentence fragment', async () => {
    await executeStudyPlan(createMock(), 'u-1', OK)
    for (const [, arg] of commitEvent.mock.calls) {
      expect(arg.title).toContain('CEN Homework')
      expect(arg.title).not.toMatch(/^I |^Hours/)
    }
  })

  it('finishes every session before the deadline', async () => {
    await executeStudyPlan(createMock(), 'u-1', OK)
    const due = new Date('2026-08-02T23:59:00Z').getTime()
    for (const [, arg] of commitEvent.mock.calls) {
      expect(new Date(arg.end_time).getTime()).toBeLessThanOrEqual(due)
    }
  })

  it('rejects a missing or non-positive estimate instead of scheduling nothing silently', async () => {
    const supabase = createMock()
    for (const bad of [{}, { ...OK, estimated_hours: 0 }, { ...OK, estimated_hours: -3 }, { subject: 'x' }]) {
      const res = await executeStudyPlan(supabase, 'u-1', bad)
      expect(res.status).toBe('failed')
    }
    expect(commitEvent).not.toHaveBeenCalled()
  })

  it('rejects an unparseable due date', async () => {
    const res = await executeStudyPlan(createMock(), 'u-1', { ...OK, due_date_iso: 'not-a-date' })
    expect(res).toMatchObject({ status: 'failed' })
  })

  it('reports failure when every session collides instead of claiming success', async () => {
    commitEvent.mockResolvedValue({ success: false, eventId: undefined, error: 'conflict' })
    const res = await executeStudyPlan(createMock(), 'u-1', OK)
    expect(res).toMatchObject({ status: 'failed' })
  })

  it('exposes eventId so a later step can chain off the plan', async () => {
    const res = await executeStudyPlan(createMock(), 'u-1', OK)
    expect(res.status).toBe('completed')
    if (res.status === 'completed') {
      expect(res.result?.eventId).toBe('ev-new')
      expect(res.result?.blocksCreated).toBeGreaterThan(0)
    }
  })
})
