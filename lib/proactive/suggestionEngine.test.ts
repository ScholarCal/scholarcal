import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateDailySuggestions } from './suggestionEngine'

// ── Supabase mock ──────────────────────────────────────────────────────────

function createMockSupabase(options: {
  events?: Record<string, unknown>[]
  existingSuggestions?: Record<string, unknown>[]
  expiredRows?: Record<string, unknown>[]
  insertError?: boolean
}) {
  let suggestionsCallCount = 0

  const supabase: any = {
    from: vi.fn((table: string) => {
      if (table === 'user_events') {
        const c: any = {}
        const methods = ['select', 'eq', 'gte', 'lte']
        for (const m of methods) c[m] = vi.fn().mockReturnValue(c)
        c.order = vi.fn().mockResolvedValue({ data: options.events ?? [], error: null })
        return c
      }

      if (table === 'agent_suggestions') {
        suggestionsCallCount++
        // First call: expire old suggestions (update chain)
        if (suggestionsCallCount === 1) {
          const c: any = {}
          const methods = ['update', 'eq', 'lt']
          for (const m of methods) c[m] = vi.fn().mockReturnValue(c)
          c.select = vi.fn().mockResolvedValue({ data: options.expiredRows ?? [], error: null })
          return c
        }
        // Subsequent calls: check existing (select chain) or insert
        const c: any = {}
        const methods = ['select', 'eq', 'gte']
        for (const m of methods) c[m] = vi.fn().mockReturnValue(c)
        c.limit = vi.fn().mockResolvedValue({ data: options.existingSuggestions ?? [], error: null })
        c.insert = vi.fn().mockResolvedValue({
          error: options.insertError ? { message: 'insert failed' } : null,
        })
        return c
      }

      const c: any = {}
      c.select = vi.fn().mockReturnValue(c)
      c.eq = vi.fn().mockResolvedValue({ data: null, error: null })
      return c
    }),
  }

  return supabase
}

beforeEach(() => vi.clearAllMocks())

describe('generateDailySuggestions', () => {
  it('TC-SE-01: no events → no suggestions inserted', async () => {
    const supabase = createMockSupabase({ events: [] })

    const result = await generateDailySuggestions(supabase, 'user-1', '2026-03-01')

    expect(result.inserted).toBe(0)
  })

  it('TC-SE-02: back-to-back events → suggestion inserted', async () => {
    const events = [
      { id: 'e1', title: 'Meeting A', start_time: '2026-03-01T09:00:00Z', end_time: '2026-03-01T10:00:00Z', location: null },
      { id: 'e2', title: 'Meeting B', start_time: '2026-03-01T10:00:00Z', end_time: '2026-03-01T11:00:00Z', location: null },
      { id: 'e3', title: 'Meeting C', start_time: '2026-03-01T11:00:00Z', end_time: '2026-03-01T12:00:00Z', location: null },
    ]

    const supabase = createMockSupabase({ events })

    const result = await generateDailySuggestions(supabase, 'user-1', '2026-03-01')

    // Should detect back-to-back and possibly other issues
    expect(result.inserted).toBeGreaterThanOrEqual(1)
  })

  it('TC-SE-03: existing suggestion for same type today → skipped (dedup)', async () => {
    const events = [
      { id: 'e1', title: 'Meeting A', start_time: '2026-03-01T09:00:00Z', end_time: '2026-03-01T10:00:00Z', location: null },
      { id: 'e2', title: 'Meeting B', start_time: '2026-03-01T10:00:00Z', end_time: '2026-03-01T11:00:00Z', location: null },
      { id: 'e3', title: 'Meeting C', start_time: '2026-03-01T11:00:00Z', end_time: '2026-03-01T12:00:00Z', location: null },
    ]

    const supabase = createMockSupabase({
      events,
      existingSuggestions: [{ id: 'existing-1' }], // pre-existing dedup match
    })

    const result = await generateDailySuggestions(supabase, 'user-1', '2026-03-01')

    // All suggestions should be skipped because existing ones already exist
    expect(result.inserted).toBe(0)
  })

  it('TC-SE-04: old pending suggestions expired', async () => {
    const supabase = createMockSupabase({
      events: [],
      expiredRows: [{ id: 'old-1' }, { id: 'old-2' }],
    })

    const result = await generateDailySuggestions(supabase, 'user-1', '2026-03-01')

    expect(result.expired).toBe(2)
  })

  it('TC-SE-05: events mapped correctly', async () => {
    const events = [
      {
        id: 'e1',
        title: 'Team Standup',
        start_time: '2026-03-01T09:00:00Z',
        end_time: '2026-03-01T09:30:00Z',
        location: 'Room 101',
      },
    ]

    const supabase = createMockSupabase({ events })

    // Should not throw — events are mapped to CalendarEvent correctly
    const result = await generateDailySuggestions(supabase, 'user-1', '2026-03-01')

    expect(result).toBeDefined()
    expect(typeof result.inserted).toBe('number')
    expect(typeof result.expired).toBe('number')
  })

  it('TC-SE-06: insert errors do not increment inserted count', async () => {
    const events = [
      { id: 'e1', title: 'A', start_time: '2026-03-01T09:00:00Z', end_time: '2026-03-01T10:00:00Z', location: null },
      { id: 'e2', title: 'B', start_time: '2026-03-01T10:00:00Z', end_time: '2026-03-01T11:00:00Z', location: null },
      { id: 'e3', title: 'C', start_time: '2026-03-01T11:00:00Z', end_time: '2026-03-01T12:00:00Z', location: null },
    ]

    const supabase = createMockSupabase({ events, insertError: true })

    const result = await generateDailySuggestions(supabase, 'user-1', '2026-03-01')

    expect(result.inserted).toBe(0)
  })
})
