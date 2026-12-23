import { beforeEach, describe, expect, it, vi } from 'vitest'

// AST-080: relocate_events must find the events it was asked to move however many
// events the owner has. It used to read the owner's events unfiltered and unordered
// with .limit(2000), but PostgREST returns at most 1000 rows, so an owner with 1,481
// events got "No events matched that. Nothing was moved." for an exact event id.
const resolveWritableCalendarDestination = vi.hoisted(() => vi.fn())
vi.mock('@/lib/sharedCalendars/destination', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/sharedCalendars/destination')>()),
  resolveWritableCalendarDestination,
}))

import { executeRelocateEvents } from './executors'

const USER = 'u-1'
const SOCIAL = '95892447-3852-46a1-b5ef-1139f19a70ea'
const MAX_ROWS = 1000 // PostgREST's default db-max-rows

type Row = {
  id: string
  user_id: string
  title: string
  start_time: string
  shared_calendar_id: string | null
  source: string | null
  status: string
}

function makeRows(): Row[] {
  const rows: Row[] = []
  for (let i = 0; i < 1500; i++) {
    rows.push({
      id: `ev-${String(i).padStart(4, '0')}`,
      user_id: USER,
      title: `Imported class ${i}`,
      start_time: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
      shared_calendar_id: null,
      source: 'ical_subscription',
      status: 'scheduled',
    })
  }
  // The event to move sits past the first 1000 rows.
  rows[1400] = {
    id: 'post-jan-17',
    user_id: USER,
    title: 'Post: Week 2 - plan around first deadlines',
    start_time: '2027-01-17T14:00:00.000Z',
    shared_calendar_id: SOCIAL,
    source: 'ai',
    status: 'confirmed',
  }
  return rows
}

/** A tiny PostgREST stand-in: filters as asked, never returns more than MAX_ROWS. */
function fakeSupabase(rows: Row[]) {
  const updates: { patch: Record<string, unknown>; ids: string[] }[] = []
  const query = () => {
    const filters: ((r: Row) => boolean)[] = []
    let window: [number, number] | null = null
    const run = () => {
      const matched = rows.filter((r) => filters.every((f) => f(r)))
      const [from, to] = window ?? [0, matched.length - 1]
      return Promise.resolve({ data: matched.slice(from, Math.min(to + 1, from + MAX_ROWS)), error: null })
    }
    const builder: any = {
      eq: (col: keyof Row, v: unknown) => { filters.push((r) => r[col] === v); return builder },
      is: (col: keyof Row, v: unknown) => { filters.push((r) => r[col] === v); return builder },
      in: (col: keyof Row, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return builder },
      gte: (col: keyof Row, v: string) => { filters.push((r) => String(r[col]) >= v); return builder },
      lt: (col: keyof Row, v: string) => { filters.push((r) => String(r[col]) < v); return builder },
      ilike: (col: keyof Row, pattern: string) => {
        const needle = pattern.replace(/^%|%$/g, '').replace(/\\([\\%_])/g, '$1').toLowerCase()
        filters.push((r) => String(r[col]).toLowerCase().includes(needle))
        return builder
      },
      order: () => builder,
      limit: (n: number) => { window = [0, n - 1]; return builder },
      range: (from: number, to: number) => { window = [from, to]; return builder },
      then: (resolve: any, reject: any) => run().then(resolve, reject),
    }
    return builder
  }
  const supabase: any = {
    from: vi.fn(() => ({
      select: () => query(),
      update: (patch: Record<string, unknown>) => ({
        in: (_col: string, ids: string[]) => ({
          eq: () => { updates.push({ patch, ids }); return Promise.resolve({ error: null }) },
        }),
      }),
    })),
  }
  return { supabase, updates }
}

beforeEach(() => {
  resolveWritableCalendarDestination.mockReset()
  resolveWritableCalendarDestination.mockResolvedValue({
    ok: true,
    destination: { id: 'personal', name: 'Personal', kind: 'personal' },
  })
})

describe('executeRelocateEvents with more events than one page', () => {
  it('moves an event named by id even when it is past the first 1000 rows', async () => {
    const { supabase, updates } = fakeSupabase(makeRows())
    const res = await executeRelocateEvents(supabase, USER, {
      event_ids: ['post-jan-17'],
      from_calendar_id: SOCIAL,
      target_calendar_id: 'personal',
    })
    expect(res.status).toBe('completed')
    expect((res as any).result.movedEventIds).toEqual(['post-jan-17'])
    expect(updates).toEqual([{ patch: { shared_calendar_id: null }, ids: ['post-jan-17'] }])
  })

  it('finds events selected by calendar and title past the first 1000 rows', async () => {
    const { supabase, updates } = fakeSupabase(makeRows())
    const res = await executeRelocateEvents(supabase, USER, {
      from_calendar_id: SOCIAL,
      title_contains: 'Post:',
      target_calendar_id: 'personal',
    })
    expect(res.status).toBe('completed')
    expect(updates[0]?.ids).toEqual(['post-jan-17'])
  })

  it('reads every page when the selection itself is larger than one page', async () => {
    resolveWritableCalendarDestination.mockResolvedValue({
      ok: true,
      destination: { id: SOCIAL, name: 'ScholarCal Social', kind: 'shared', role: 'owner' },
    })
    const { supabase, updates } = fakeSupabase(makeRows())
    const res = await executeRelocateEvents(supabase, USER, {
      source: 'ical_subscription',
      target_calendar_id: SOCIAL,
    })
    expect(res.status).toBe('completed')
    expect(updates.flatMap((u) => u.ids)).toHaveLength(1499)
  })
})
