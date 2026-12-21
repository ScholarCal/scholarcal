import { describe, expect, it, vi } from 'vitest'
import { executeCheckAvailability } from './executors'

function supabaseMock(conflicts: Array<Record<string, unknown>> = []) {
  const terminal = vi.fn(async () => ({ data: conflicts, error: null }))
  const from = vi.fn((table: string) => {
    if (table !== 'user_events') throw new Error(`Unexpected table: ${table}`)
    const chain: any = {}
    chain.select = vi.fn(() => chain)
    chain.eq = vi.fn(() => chain)
    chain.in = vi.fn(() => chain)
    chain.lt = vi.fn(() => chain)
    chain.gt = vi.fn(() => chain)
    chain.or = vi.fn(() => terminal())
    chain.then = (resolve: (value: unknown) => unknown) => terminal().then(resolve)
    return chain
  })
  return { client: { from } as never, terminal }
}

describe('executeCheckAvailability', () => {
  it('checks an all-day local date as a midnight-to-midnight interval', async () => {
    const { client } = supabaseMock()
    const result = await executeCheckAvailability(client, 'user-1', {
      date: '2026-10-17',
      all_day: true,
      timezone: 'America/New_York',
    })

    expect(result).toMatchObject({
      status: 'completed',
      result: { available: true, date: '2026-10-17', all_day: true },
    })
    const chain = (client as any).from.mock.results[0].value
    expect(chain.lt).toHaveBeenCalledWith('start_time', '2026-10-18T04:00:00.000Z')
    expect(chain.gt).toHaveBeenCalledWith('end_time', '2026-10-17T04:00:00.000Z')
    expect(chain.or).not.toHaveBeenCalled()
  })

  it('ignores informational all-day entries for a timed availability check', async () => {
    const { client } = supabaseMock()
    const result = await executeCheckAvailability(client, 'user-1', {
      date: '2026-10-18',
      start_time: '21:00',
      end_time: '22:00',
      timezone: 'America/New_York',
    })

    expect(result.status).toBe('completed')
    const chain = (client as any).from.mock.results[0].value
    expect(chain.or).toHaveBeenCalledWith('all_day.is.null,all_day.eq.false')
  })

  it('still requires clock times for a timed availability check', async () => {
    const { client } = supabaseMock()
    const result = await executeCheckAvailability(client, 'user-1', {
      date: '2026-10-17',
      timezone: 'America/New_York',
    })
    expect(result).toEqual({
      status: 'failed',
      error: 'Missing date, or start_time/end_time for a timed availability check',
    })
  })
})
