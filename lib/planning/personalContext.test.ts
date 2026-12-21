import { describe, expect, it, vi } from 'vitest'
import { PersonalPlanningContextService, type PersonalMemoryReader } from './personalContext'

type Result = { data: any; error: null | { message: string } }

function fakeDb(results: Record<string, Result>) {
  const calls: Array<{ table: string; method: string; args: unknown[] }> = []
  return {
    calls,
    from(table: string) {
      const builder: any = {}
      for (const method of ['select', 'eq', 'lt', 'gt', 'not', 'in', 'or', 'order', 'limit', 'maybeSingle']) {
        builder[method] = (...args: unknown[]) => {
          calls.push({ table, method, args })
          if (method === 'maybeSingle') return Promise.resolve(results[table])
          return builder
        }
      }
      builder.then = (resolve: (value: Result) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve(results[table]).then(resolve, reject)
      return builder
    },
  }
}

const NOW = new Date('2026-07-22T15:00:00.000Z')
const END = new Date('2026-07-25T15:00:00.000Z')

describe('PersonalPlanningContextService', () => {
  it('encapsulates owner data as free windows, urgent tasks, roles, and redacted memories', async () => {
    const db = fakeDb({
      user_settings: { data: { timezone: 'America/Jamaica' }, error: null },
      user_events: {
        data: [{
          start_time: '2026-07-22T17:00:00.000Z',
          end_time: '2026-07-22T18:00:00.000Z',
          all_day: false,
        }],
        error: null,
      },
      tasks: {
        data: [
          { id: 'due', title: 'CEN homework', due_at: '2026-07-22T23:30:00.000Z', priority: 'high', status: 'ready', estimated_hours: 2, source_type: 'canvas_assignment' },
          { id: 'later', title: 'Pack', due_at: '2026-07-24T12:00:00.000Z', priority: 'medium', status: 'inbox', estimated_hours: null, source_type: 'manual' },
        ],
        error: null,
      },
      shared_calendars: { data: [{ id: 'owned', name: 'Alice + Bob' }], error: null },
      shared_calendar_members: {
        data: [
          { role: 'owner', accepted_at: '2026-07-01T00:00:00Z', shared_calendars: { id: 'owned', name: 'Alice + Bob' } },
          { role: 'viewer', accepted_at: '2026-07-01T00:00:00Z', shared_calendars: { id: 'family', name: 'Family' } },
        ],
        error: null,
      },
    })
    const memory: PersonalMemoryReader = {
      find: vi.fn().mockResolvedValue([{
        id: 'memory-1',
        content: 'I focus best before lunch',
        category: 'schedule_habit',
        metadata: { private_internal_note: 'must not leak' },
        source: 'assistant',
        created_at: '2026-07-20T00:00:00Z',
        similarity: 0.91,
      }]),
    }

    const view = await new PersonalPlanningContextService(db as any, memory).load('user-1', {
      start: NOW,
      end: END,
      now: NOW,
      query: 'fit homework and packing',
    })

    expect(view.timezone).toBe('America/Jamaica')
    expect(view.urgent_tasks.map((task) => task.id)).toEqual(['due'])
    expect(view.upcoming_tasks).toHaveLength(2)
    expect(view.calendars).toEqual([
      { id: 'owned', name: 'Alice + Bob', role: 'owner' },
      { id: 'family', name: 'Family', role: 'viewer' },
    ])
    expect(view.preferences).toEqual([{
      content: 'I focus best before lunch',
      category: 'schedule_habit',
      similarity: 0.91,
    }])
    expect(JSON.stringify(view)).not.toContain('private_internal_note')
    expect(view.free_windows.length).toBeGreaterThan(0)
    expect(db.calls).toContainEqual({ table: 'user_events', method: 'eq', args: ['user_id', 'user-1'] })
    expect(memory.find).toHaveBeenCalledWith('user-1', 'fit homework and packing')
  })

  it('fails closed when an authoritative relational surface cannot be loaded', async () => {
    const db = fakeDb({
      user_settings: { data: null, error: null },
      user_events: { data: null, error: { message: 'events offline' } },
      tasks: { data: [], error: null },
      shared_calendars: { data: [], error: null },
      shared_calendar_members: { data: [], error: null },
    })
    const memory: PersonalMemoryReader = { find: vi.fn().mockResolvedValue([]) }

    await expect(new PersonalPlanningContextService(db as any, memory).load('user-1', {
      start: NOW,
      end: END,
      now: NOW,
    })).rejects.toThrow('Unable to load events: events offline')
  })

  it('keeps proposed free windows inside a future requested range', async () => {
    const db = fakeDb({
      user_settings: { data: null, error: null },
      user_events: { data: [], error: null },
      tasks: { data: [], error: null },
      shared_calendars: { data: [], error: null },
      shared_calendar_members: { data: [], error: null },
    })
    const memory: PersonalMemoryReader = { find: vi.fn().mockResolvedValue([]) }
    const start = new Date('2026-07-27T00:00:00.000Z')
    const end = new Date('2026-07-29T00:00:00.000Z')

    const view = await new PersonalPlanningContextService(db as any, memory).load('user-1', {
      start,
      end,
      now: NOW,
    })

    expect(view.timezone).toBe('UTC')
    expect(view.free_windows.length).toBeGreaterThan(0)
    expect(view.free_windows.every((window) => new Date(window.start) >= start)).toBe(true)
    expect(view.free_windows.every((window) => new Date(window.start) < end)).toBe(true)
  })

  function emptyDb(settings: Result) {
    return fakeDb({
      user_settings: settings,
      user_events: { data: [], error: null },
      tasks: { data: [], error: null },
      shared_calendars: { data: [], error: null },
      shared_calendar_members: { data: [], error: null },
    })
  }
  const memory: PersonalMemoryReader = { find: vi.fn().mockResolvedValue([]) }
  const dayStart = new Date('2026-07-27T00:00:00.000Z')
  const dayEnd = new Date('2026-07-28T00:00:00.000Z')

  it('bounds free windows by the owner saved working hours', async () => {
    const view = await new PersonalPlanningContextService(emptyDb({
      data: { timezone: 'UTC', day_start_hour: 7, day_end_hour: 23 }, error: null,
    }) as any, memory).load('user-1', { start: dayStart, end: dayEnd, now: NOW })
    expect(view.working_hours).toEqual({ day_start_hour: 7, day_end_hour: 23, source: 'settings' })
    expect(view.free_windows[0]).toMatchObject({ start: '2026-07-27T07:00:00.000Z', end: '2026-07-27T23:00:00.000Z' })
  })

  it('keeps the 9-21 default when nothing is saved', async () => {
    const view = await new PersonalPlanningContextService(emptyDb({ data: null, error: null }) as any, memory)
      .load('user-1', { start: dayStart, end: dayEnd, now: NOW })
    expect(view.working_hours).toEqual({ day_start_hour: 9, day_end_hour: 21, source: 'default' })
    expect(view.free_windows[0]).toMatchObject({ start: '2026-07-27T09:00:00.000Z', end: '2026-07-27T21:00:00.000Z' })
  })

  it('lets a request window run past midnight and override saved hours', async () => {
    const view = await new PersonalPlanningContextService(emptyDb({
      data: { timezone: 'UTC', day_start_hour: 9, day_end_hour: 21 }, error: null,
    }) as any, memory).load('user-1', { start: dayStart, end: dayEnd, now: NOW, dayStartHour: 10, dayEndHour: 25 })
    expect(view.working_hours.source).toBe('request')
    // The overnight hour falls outside the requested (and checked) range.
    expect(view.free_windows[0]).toMatchObject({ start: '2026-07-27T10:00:00.000Z', end: '2026-07-28T00:00:00.000Z', minutes: 840 })
  })

  it('runs an overnight window past midnight when the range covers it', async () => {
    const view = await new PersonalPlanningContextService(emptyDb({ data: { timezone: 'UTC' }, error: null }) as any, memory)
      .load('user-1', { start: dayStart, end: new Date('2026-07-28T02:00:00.000Z'), now: NOW, dayStartHour: 10, dayEndHour: 25 })
    expect(view.free_windows[0]).toMatchObject({ start: '2026-07-27T10:00:00.000Z', end: '2026-07-28T01:00:00.000Z', minutes: 900 })
  })

  it('never advertises unchecked time past the range end (busy event just after end)', async () => {
    // The busy-event read is bounded by `end`, so this appointment is never
    // returned to the service — exactly as the real query would behave.
    const db = fakeDb({
      user_settings: { data: { timezone: 'UTC' }, error: null },
      user_events: { data: [], error: null },
      tasks: { data: [], error: null },
      shared_calendars: { data: [], error: null },
      shared_calendar_members: { data: [], error: null },
    })
    const view = await new PersonalPlanningContextService(db as any, memory)
      .load('user-1', { start: dayStart, end: dayEnd, now: NOW, dayStartHour: 10, dayEndHour: 25 })
    const eventsQueryEnd = db.calls.find((call) => call.table === 'user_events' && call.method === 'lt')?.args[1]
    expect(eventsQueryEnd).toBe(dayEnd.toISOString())
    const unchecked = { start: Date.parse('2026-07-28T00:15:00.000Z'), end: Date.parse('2026-07-28T00:45:00.000Z') }
    for (const window of view.free_windows) {
      expect(Date.parse(window.end)).toBeLessThanOrEqual(dayEnd.getTime())
      expect(Date.parse(window.start) < unchecked.end && Date.parse(window.end) > unchecked.start).toBe(false)
      expect(window.minutes).toBe(Math.round((Date.parse(window.end) - Date.parse(window.start)) / 60_000))
    }
    expect(view.free_windows[0].display).toMatch(/10:00 AM – 12:00 AM/)
  })
})
