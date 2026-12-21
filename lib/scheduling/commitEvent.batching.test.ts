import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/supabase'
vi.mock('@/lib/notifications/reminderQueue', () => ({
  syncEventReminderQueue: vi.fn(async () => ({})),
}))
import { commitEvent } from './commitEvent'

const window = (day: number, start = 14, end = 15) => ({
  start_time: new Date(Date.UTC(2026, 2, day, start)).toISOString(),
  end_time: new Date(Date.UTC(2026, 2, day, end)).toISOString(),
})
const payload = {
  userId: 'owner', title: 'Weekly', ...window(10),
  recurrence_rule: 'RRULE:FREQ=WEEKLY;COUNT=2',
  occurrences: [window(17), window(10)],
  reminder_schedule: [],
}
type Row = ReturnType<typeof window> & { id: string; user_id?: string; all_day?: boolean; status?: string }

function database(rows: Row[], cap = 1000, options: { missingCount?: boolean; failRead?: number } = {}) {
  const reads: Array<Record<string, any>> = []
  const insert = vi.fn((values: Row[]) => ({ select: async () => ({ data: values, error: null }) }))
  const db = { from: vi.fn((table: string) => {
    if (table === 'audit_events') return { insert: async () => ({ error: null }) }
    if (table !== 'user_events') throw new Error('Unexpected table: ' + table)
    const filters: Record<string, any> = { excluded: [] }
    const q: any = {
      select: (_columns: string, opts?: unknown) => { filters.options = opts; return q },
      eq: (_field: string, value: string) => { filters.owner = value; return q },
      in: (_field: string, values: string[]) => { filters.statuses = values; return q },
      or: (value: string) => { filters.allDay = value; return q },
      neq: (_field: string, value: string) => { filters.excluded.push(value); return q },
      lt: (_field: string, value: string) => { filters.end = value; return q },
      gt: (_field: string, value: string) => { filters.start = value; return q },
      insert,
      then: (resolve: (value: unknown) => unknown) => {
        reads.push(filters)
        const matching = rows.filter(row =>
          row.start_time < filters.end && row.end_time > filters.start &&
          !filters.excluded.includes(row.id) &&
          (row.user_id ?? 'owner') === filters.owner &&
          filters.statuses.includes(row.status ?? 'confirmed') &&
          !(filters.allDay && row.all_day))
        return Promise.resolve({
          data: matching.slice(0, cap),
          count: options.missingCount ? null : matching.length,
          error: options.failRead === reads.length ? { message: 'read failed' } : null,
        }).then(resolve)
      },
    }
    return q
  }) }
  return { db: db as unknown as SupabaseClient<Database>, reads, insert }
}

describe('ACC-PERF-005 recurrence conflict batching', () => {
  it('uses one span read, filters gaps and touching endpoints, and applies owner/status/all-day/exclusions', async () => {
    const { db, reads } = database([
      { id: 'gap', ...window(12) }, { id: 'touch-before', ...window(10, 13, 14) },
      { id: 'touch-after', ...window(17, 15, 16) }, { id: 'excluded', ...window(17) },
      { id: 'other-owner', ...window(17), user_id: 'other' },
      { id: 'cancelled', ...window(17), status: 'cancelled' },
      { id: 'all-day', ...window(17), all_day: true },
    ])
    expect((await commitEvent(db, { ...payload, excludeEventIds: ['excluded'] })).success).toBe(true)
    expect(reads).toHaveLength(1)
    expect(reads[0]).toMatchObject({ start: window(10).start_time, end: window(17).end_time })
  })

  it('finds a conflict at a later occurrence and does not insert', async () => {
    const row = { id: 'later', ...window(17) }
    const { db, reads, insert } = database([row])
    expect(await commitEvent(db, payload)).toEqual({ success: false, conflict: true, conflicts: [row] })
    expect(reads).toHaveLength(1)
    expect(insert).not.toHaveBeenCalled()
  })

  it('falls back when a cap below 1,000 hides a real conflict behind a gap event', async () => {
    const row = { id: 'later', ...window(17) }
    const { db, reads, insert } = database([{ id: 'gap', ...window(12) }, row], 1)
    expect(await commitEvent(db, payload)).toEqual({ success: false, conflict: true, conflicts: [row] })
    expect(reads).toHaveLength(3)
    expect(insert).not.toHaveBeenCalled()
  })

  it('does not trust a span without a count', async () => {
    const { db, reads } = database([], 1000, { missingCount: true })
    expect((await commitEvent(db, payload)).success).toBe(true)
    expect(reads).toHaveLength(3)
  })

  it('deduplicates conflicts spanning nested and unsorted windows', async () => {
    const row = { id: 'long', ...window(10, 13, 18) }
    const { db } = database([row])
    expect(await commitEvent(db, { ...payload, occurrences: [window(10, 16, 17), window(10, 14, 18)] }))
      .toEqual({ success: false, conflict: true, conflicts: [row] })
  })

  it.each([1, 2])('fails closed on span or fallback read failure %s', async failRead => {
    const { db, insert } = database([], 1000, { missingCount: true, failRead })
    expect(await commitEvent(db, payload)).toEqual({ success: false, conflict: false, error: 'read failed' })
    expect(insert).not.toHaveBeenCalled()
  })
})
