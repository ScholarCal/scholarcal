import { describe, expect, it } from 'vitest'
import { AgentCalendarDirectory } from './agentCalendars'

type Row = Record<string, any>

/**
 * In-memory tables with an async hop on every request, so two concurrent
 * creates interleave the way two API requests would: both owned-calendar
 * reads finish before either insert lands.
 */
function memoryDb() {
  const tables: Record<string, Row[]> = { shared_calendars: [], shared_calendar_members: [], audit_events: [] }
  let sequence = 0
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
  function query(table: string) {
    const filters: Array<(row: Row) => boolean> = []
    let op: 'select' | 'insert' | 'upsert' | 'delete' = 'select'
    let payload: Row = {}
    const run = async () => {
      await tick()
      const rows = tables[table]
      if (op === 'insert' || op === 'upsert') {
        sequence += 1
        const row = { id: `${table}-${sequence}`, created_at: new Date(Date.UTC(2026, 10, 18, 0, 0, sequence)).toISOString(), ...payload }
        rows.push(row)
        return { data: [row], error: null }
      }
      const matched = rows.filter((row) => filters.every((filter) => filter(row)))
      if (op === 'delete') {
        tables[table] = rows.filter((row) => !matched.includes(row))
        // shared_calendar_members.calendar_id has ON DELETE CASCADE.
        if (table === 'shared_calendars') {
          const ids = new Set(matched.map((row) => row.id))
          tables.shared_calendar_members = tables.shared_calendar_members.filter((row) => !ids.has(row.calendar_id))
        }
      }
      return { data: matched, error: null }
    }
    const builder: any = {
      select: () => builder,
      insert: (value: Row) => { op = 'insert'; payload = value; return builder },
      upsert: (value: Row) => { op = 'upsert'; payload = value; return builder },
      delete: () => { op = 'delete'; return builder },
      eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return builder },
      single: async () => { const result = await run(); return { data: result.data[0] ?? null, error: null } },
      then: (resolve: any, reject: any) => run().then(resolve, reject),
    }
    return builder
  }
  return { tables, db: { from: query } }
}

describe('AgentCalendarDirectory.create', () => {
  it('TC-ACAL-01: concurrent creates of the same name converge on one calendar', async () => {
    const { tables, db } = memoryDb()
    const directory = new AgentCalendarDirectory(db)

    const [first, second] = await Promise.all([
      directory.create('user-1', { name: 'Business' }),
      directory.create('user-1', { name: '  business ' }),
    ])

    expect(tables.shared_calendars).toHaveLength(1)
    expect(first.calendar.id).toBe(second.calendar.id)
    expect(first.calendar.id).toBe(tables.shared_calendars[0].id)
    expect([first.created, second.created].sort()).toEqual([false, true])
    // The surviving calendar keeps exactly its owner membership; the loser's is gone.
    expect(tables.shared_calendar_members).toEqual([
      expect.objectContaining({ calendar_id: tables.shared_calendars[0].id, user_id: 'user-1', role: 'owner' }),
    ])
  })

  it('TC-ACAL-02: a sequential repeat returns the existing calendar without inserting', async () => {
    const { tables, db } = memoryDb()
    const directory = new AgentCalendarDirectory(db)
    const created = await directory.create('user-1', { name: 'Business' })
    const repeated = await directory.create('user-1', { name: 'BUSINESS' })
    expect(created.created).toBe(true)
    expect(repeated).toMatchObject({ created: false, calendar: { id: created.calendar.id } })
    expect(tables.shared_calendars).toHaveLength(1)
  })

  it('TC-ACAL-03: other owners and other names are unaffected', async () => {
    const { tables, db } = memoryDb()
    const directory = new AgentCalendarDirectory(db)
    const results = await Promise.all([
      directory.create('user-1', { name: 'Business' }),
      directory.create('user-2', { name: 'Business' }),
      directory.create('user-1', { name: 'Gym' }),
    ])
    expect(results.every((result) => result.created)).toBe(true)
    expect(tables.shared_calendars).toHaveLength(3)
  })
})
