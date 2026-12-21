import { describe, expect, it, vi } from 'vitest'

import { CombinedAssistantEventReader, ConnectedCalendarEventReader, type ConnectedEventRow } from './connectedCalendarReader'
import { formatAssistantEvents } from './formatEvents'
import type { AssistantEventReader } from './types'

const TIMEZONE = 'America/Jamaica' // UTC-5
const DEC_16 = { startIso: '2026-12-16T05:00:00.000Z', endIso: '2026-12-17T05:00:00.000Z' }

/** A query that ignores its filters: the reader must place and filter rows itself. */
function queryOver(rows: ConnectedEventRow[]) {
  const query: any = {
    gte: () => query, lte: () => query, lt: () => query, gt: () => query, or: () => query, order: () => query,
    limit: async () => ({ data: rows, error: null }),
  }
  return () => query
}

function reader(rows: ConnectedEventRow[], mirroredIds: string[] = []) {
  return new ConnectedCalendarEventReader(queryOver(rows), { mirrored: async () => new Set(mirroredIds) }, { timezone: TIMEZONE })
}

describe('connected calendar events for the assistant (AST-016)', () => {
  it('TC-AST-CONN-1: a Google event on the named day is shown as view only, with no id to update', async () => {
    const rows = await reader([
      { id: 'g1', provider: 'google', title: '[Google] Dentist', location: 'Kingston', start_time: '2026-12-16T19:00:00.000Z', end_time: '2026-12-16T20:00:00.000Z' },
    ]).overlapping(DEC_16, 40)
    expect(rows).toMatchObject([{ id: 'connected:g1', title: 'Dentist', source: 'google', view_only: true }])

    const text = formatAssistantEvents({ events: rows, coverage: [] }, { timezone: TIMEZONE, sharedCalendarName: () => null })
    expect(text).toContain('Wed, Dec 16, 2026:\n• "Dentist" 2:00 PM – 3:00 PM @ Kingston [Google Calendar, view only]')
    expect(text).not.toContain('id: connected:g1')
  })

  it('TC-AST-CONN-2: a Canvas item sits on its due date, not on the day it unlocked', async () => {
    const canvas: ConnectedEventRow = {
      id: 'c1', provider: 'canvas', title: 'HW 9', start_time: '2026-12-01T05:00:00.000Z', end_time: '2026-12-17T04:59:00.000Z',
    }
    const onDueDay = await reader([canvas]).overlapping(DEC_16, 40)
    expect(onDueDay).toMatchObject([{ start_time: '2026-12-17T04:59:00.000Z', end_time: '2026-12-17T04:59:00.000Z' }])
    const text = formatAssistantEvents({ events: onDueDay, coverage: [] }, { timezone: TIMEZONE, sharedCalendarName: () => null })
    expect(text).toContain('• "HW 9" at 11:59 PM [Canvas, view only]')

    const dayBefore = await reader([canvas]).overlapping({ startIso: '2026-12-10T05:00:00.000Z', endIso: '2026-12-11T05:00:00.000Z' }, 40)
    expect(dayBefore).toEqual([])
  })

  it('TC-AST-CONN-3: an all-day entry stored at UTC midnight lands on its own day', async () => {
    const holiday: ConnectedEventRow = {
      id: 'g2', provider: 'google', title: 'Family day', all_day: true, start_time: '2026-12-16T00:00:00.000Z', end_time: '2026-12-17T00:00:00.000Z',
    }
    expect(await reader([holiday]).overlapping(DEC_16, 40)).toMatchObject([
      { start_time: '2026-12-16T05:00:00.000Z', end_time: '2026-12-17T05:00:00.000Z', all_day: true },
    ])
    // In UTC-5 the stored instants fall on the evening of Dec 15; it is not a Dec 15 event.
    expect(await reader([holiday]).overlapping({ startIso: '2026-12-15T05:00:00.000Z', endIso: '2026-12-16T05:00:00.000Z' }, 40)).toEqual([])
  })

  it('TC-AST-CONN-4: a copy of an event ScholarCal already has is left out', async () => {
    const rows = await reader([
      { id: 'g1', provider: 'google', title: 'Gym', start_time: '2026-12-16T19:00:00.000Z', end_time: '2026-12-16T20:00:00.000Z' },
      { id: 'g3', provider: 'microsoft', title: 'Standup', start_time: '2026-12-16T14:00:00.000Z', end_time: '2026-12-16T14:30:00.000Z' },
    ], ['g1']).overlapping(DEC_16, 40)
    expect(rows.map((row) => row.title)).toEqual(['Standup'])
  })

  it('TC-AST-CONN-5: a connected calendar that cannot be read never hides ScholarCal events', async () => {
    const own: AssistantEventReader = {
      nearby: async () => [{ id: 'e1', title: 'Exam', start_time: '2026-12-16T15:00:00.000Z', end_time: '2026-12-16T17:00:00.000Z' }],
      overlapping: async () => [{ id: 'e1', title: 'Exam', start_time: '2026-12-16T15:00:00.000Z', end_time: '2026-12-16T17:00:00.000Z' }],
      titled: async () => [],
    }
    const broken: AssistantEventReader = {
      nearby: async () => { throw new Error('offline') },
      overlapping: async () => { throw new Error('offline') },
      titled: async () => { throw new Error('offline') },
    }
    const failed = vi.fn()
    const combined = new CombinedAssistantEventReader(own, [broken], failed)
    expect((await combined.overlapping(DEC_16, 40)).map((row) => row.id)).toEqual(['e1'])
    expect((await combined.nearby(new Date('2026-12-02T15:00:00.000Z'))).map((row) => row.id)).toEqual(['e1'])
    expect(failed).toHaveBeenCalledTimes(2)
  })

  it('TC-AST-CONN-6: both calendars come back as one list in time order', async () => {
    const own: AssistantEventReader = {
      nearby: async () => [],
      overlapping: async () => [{ id: 'e1', title: 'Exam', start_time: '2026-12-16T15:00:00.000Z', end_time: '2026-12-16T17:00:00.000Z' }],
      titled: async () => [],
    }
    const combined = new CombinedAssistantEventReader(own, [reader([
      { id: 'g3', provider: 'microsoft', title: 'Standup', start_time: '2026-12-16T14:00:00.000Z', end_time: '2026-12-16T14:30:00.000Z' },
    ])])
    expect((await combined.overlapping(DEC_16, 40)).map((row) => row.title)).toEqual(['Standup', 'Exam'])
  })
})
