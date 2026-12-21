import { describe, expect, it, vi } from 'vitest'

import type { BusySpan } from '@/lib/scheduling/freeWindows'
import { CombinedBusySpanSource, OptionalBusySpanSource, QueryBusySpanSource } from './busySources'
import { AssistantFreeTimeFinder, allFreeWindows } from './freeTimeFinder'
import { formatFreeTime } from './formatFreeTime'
import type { BusySpanSource } from './types'

const TIMEZONE = 'America/Jamaica' // UTC-5, no daylight saving
const NOW = new Date('2026-12-02T15:00:00.000Z') // Wednesday, Dec 2, 10:00 AM
const HOURS = { bufferMinutes: 0, dayStartHour: 9, dayEndHour: 21 }

function source(spans: BusySpan[]): BusySpanSource {
  return {
    busyBetween: async (startIso, endIso) => spans.filter((span) => span.start_time < endIso && span.end_time > startIso),
  }
}

function find(text: string, spans: BusySpan[] = []) {
  return new AssistantFreeTimeFinder(source(spans)).find({ text, now: NOW, timezone: TIMEZONE, hours: HOURS })
}

describe('assistant free time (AST-015, AST-016)', () => {
  it('TC-AST-FREE-1: open time is found past the coming week without being asked', async () => {
    const [near] = await find('find me time for the gym')
    expect(near.label).toBe('Next 14 days')
    // Dec 15 is the 14th day: day 8 and later were invisible when the limit was 7 days.
    expect(near.windows.some((window) => window.display.startsWith('Tue, Dec 15'))).toBe(true)
    expect(near.windows.some((window) => window.display.startsWith('Wed, Dec 16'))).toBe(false)
  })

  it('TC-AST-FREE-2: a day the owner names weeks ahead gets its own open time', async () => {
    const sections = await find('when am I free on january 20?', [
      { start_time: '2027-01-20T15:00:00.000Z', end_time: '2027-01-20T17:00:00.000Z' }, // 10 AM – 12 PM
    ])
    const named = sections.find((section) => section.label === 'Wed, Jan 20, 2027')
    expect(named?.windows.map((window) => window.display)).toEqual([
      'Wed, Jan 20 9:00 AM – 10:00 AM',
      'Wed, Jan 20 12:00 PM – 9:00 PM',
    ])
    expect(named?.complete).toBe(true)
  })

  it('TC-AST-FREE-3: a named month is covered day by day and never runs past its end', async () => {
    const sections = await find('find free time in january')
    const month = sections.find((section) => section.label === 'January 2027')
    expect(month?.windows[0].display).toBe('Fri, Jan 1 9:00 AM – 9:00 PM')
    expect(month?.windows.at(-1)?.display).toBe('Sun, Jan 31 9:00 AM – 9:00 PM')
  })

  it('TC-AST-FREE-4: a day inside the near days is not listed twice', async () => {
    const sections = await find('am I free tomorrow?')
    expect(sections.map((section) => section.label)).toEqual(['Next 14 days'])
  })

  it('TC-AST-FREE-5: a period that reaches past the near days says it starts from now', async () => {
    const sections = await find('what is open in december?')
    expect(sections.map((section) => section.label)).toEqual(['Next 14 days', 'December 2026, from now on'])
    const every = allFreeWindows(sections)
    expect(new Set(every.map((window) => window.start)).size).toBe(every.length)
    expect(every.map((window) => window.start)).toEqual(every.map((window) => window.start).slice().sort())
  })

  it('TC-AST-FREE-6: busy time on a connected calendar closes the window, and an unreadable one is skipped', async () => {
    const own = source([])
    const google = source([{ start_time: '2026-12-02T23:00:00.000Z', end_time: '2026-12-03T02:00:00.000Z' }]) // 6 – 9 PM today
    const withGoogle = await new AssistantFreeTimeFinder(new CombinedBusySpanSource([own, google]))
      .find({ text: '', now: NOW, timezone: TIMEZONE, hours: HOURS })
    expect(withGoogle[0].windows[0].display).toBe('Wed, Dec 2 10:00 AM – 6:00 PM')

    const failed = vi.fn()
    const broken = new OptionalBusySpanSource({ busyBetween: async () => { throw new Error('offline') } }, failed)
    const withoutGoogle = await new AssistantFreeTimeFinder(new CombinedBusySpanSource([own, broken]))
      .find({ text: '', now: NOW, timezone: TIMEZONE, hours: HOURS })
    expect(withoutGoogle[0].windows[0].display).toBe('Wed, Dec 2 10:00 AM – 9:00 PM')
    expect(failed).toHaveBeenCalled()
  })

  it('TC-AST-FREE-7: the busy read asks for events that overlap the stretch, earliest first', async () => {
    const calls: string[] = []
    const query: any = {
      lt: (column: string, value: string) => { calls.push(`lt ${column} ${value}`); return query },
      gt: (column: string, value: string) => { calls.push(`gt ${column} ${value}`); return query },
      order: (column: string) => { calls.push(`order ${column}`); return query },
      limit: async (count: number) => { calls.push(`limit ${count}`); return { data: [], error: null } },
    }
    await new QueryBusySpanSource(() => query).busyBetween('2026-12-02T00:00:00.000Z', '2026-12-09T00:00:00.000Z')
    expect(calls).toEqual([
      'lt start_time 2026-12-09T00:00:00.000Z',
      'gt end_time 2026-12-02T00:00:00.000Z',
      'order start_time',
      'limit 1000',
    ])
  })

  it('TC-AST-FREE-8: the section names each stretch and says a stated time is the owner\'s to choose', async () => {
    const text = formatFreeTime(await find('when am I free on january 20?'))
    expect(text).not.toContain('next 7 days')
    expect(text).toContain('\nNext 14 days:\n• Wed, Dec 2 10:00 AM – 9:00 PM (660 min free)')
    expect(text).toContain('\nWed, Jan 20, 2027:\n• Wed, Jan 20 9:00 AM – 9:00 PM (720 min free)')
    expect(text).toContain('A clock time the user states themselves is their decision')
    expect(formatFreeTime([])).toBe('')
  })
})
