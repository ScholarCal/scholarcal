import { describe, expect, it } from 'vitest'
import { rankProposalSlots } from './proposalRanking'

const WINDOW = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-07T00:00:00.000Z' }
const INTENT = { title: 'Coffee', durationMinutes: 60 }

const MONDAY_BUSY_DAY = { start: '2026-08-03T12:00:00.000Z', end: '2026-08-03T13:00:00.000Z' }
const TUESDAY_CLEAR = { start: '2026-08-04T10:00:00.000Z', end: '2026-08-04T11:00:00.000Z' }
const THREE_AM = { start: '2026-08-05T03:00:00.000Z', end: '2026-08-05T04:00:00.000Z' }

function db(rows: Record<string, { data?: unknown; error?: { message: string } }>) {
  return {
    from(table: string) {
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        lt: () => builder,
        gt: () => builder,
        maybeSingle: () => Promise.resolve(rows[table] ?? { data: null, error: null }),
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve(rows[table] ?? { data: [], error: null }).then(resolve),
      }
      return builder
    },
  } as any
}

const EMPTY_DB = db({
  user_events: { data: [{ start_time: '2026-08-03T09:00:00Z', end_time: '2026-08-03T16:00:00Z' }] },
  external_events: { data: [] },
  user_settings: { data: { timezone: 'UTC' } },
  user_rules: { data: [] },
})

describe('rankProposalSlots', () => {
  it('TC-PR-01: drops a candidate the owner\'s hours make unusable', async () => {
    const result = await rankProposalSlots({
      db: EMPTY_DB,
      userId: 'user-1',
      candidates: [THREE_AM, TUESDAY_CLEAR],
      window: WINDOW,
      intent: INTENT,
    })

    expect(result.slots).toEqual([TUESDAY_CLEAR])
  })

  it('TC-PR-02: puts the emptier day first', async () => {
    const result = await rankProposalSlots({
      db: EMPTY_DB,
      userId: 'user-1',
      candidates: [MONDAY_BUSY_DAY, TUESDAY_CLEAR],
      window: WINDOW,
      intent: INTENT,
    })

    // Monday carries 7h of commitments and conflicts outright; Tuesday is free.
    expect(result.slots[0]).toEqual(TUESDAY_CLEAR)
  })

  it('TC-PR-03: a single candidate is passed through untouched and not degraded', async () => {
    const result = await rankProposalSlots({
      db: EMPTY_DB,
      userId: 'user-1',
      candidates: [TUESDAY_CLEAR],
      window: WINDOW,
      intent: INTENT,
    })

    expect(result.slots).toEqual([TUESDAY_CLEAR])
    expect(result.degraded).toBe(false)
  })

  it('TC-PR-04: never empties the proposal when every candidate is illegal', async () => {
    const result = await rankProposalSlots({
      db: EMPTY_DB,
      userId: 'user-1',
      candidates: [THREE_AM, { start: '2026-08-06T04:00:00.000Z', end: '2026-08-06T05:00:00.000Z' }],
      window: WINDOW,
      intent: INTENT,
    })

    // Better to propose a poor time than to send a proposal with no times.
    expect(result.slots).toHaveLength(2)
    expect(result.degraded).toBe(true)
  })

  it('TC-PR-05: a failing database returns the original order rather than throwing', async () => {
    const broken = db({ user_events: { error: { message: 'permission denied' } } })

    const result = await rankProposalSlots({
      db: broken,
      userId: 'user-1',
      candidates: [MONDAY_BUSY_DAY, TUESDAY_CLEAR],
      window: WINDOW,
      intent: INTENT,
    })

    expect(result.slots).toEqual([MONDAY_BUSY_DAY, TUESDAY_CLEAR])
    expect(result.degraded).toBe(true)
  })

  it('TC-PR-06: does not call a model unless the caller opts in', async () => {
    // No transport is configured and no API key is needed, because
    // enableModel defaults to false — rules alone decide the order.
    const result = await rankProposalSlots({
      db: EMPTY_DB,
      userId: 'user-1',
      candidates: [MONDAY_BUSY_DAY, TUESDAY_CLEAR],
      window: WINDOW,
      intent: INTENT,
    })

    expect(result.degraded).toBe(false)
    expect(result.slots).toHaveLength(1)
  })
})
